import type { ShooterVoiceSignal } from "./shooterTypes";
import type { ShooterClient } from "./shooterRemote";

export type ShooterVoiceState = "off" | "connecting" | "on";

export class ShooterVoiceChat {
  private connection: RTCPeerConnection | null = null;
  private stream: MediaStream | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteReady = false;
  private enabled = false;
  private closed = false;
  private signaling = Promise.resolve();
  private readonly audio = new Audio();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly client: ShooterClient,
    private readonly seat: 0 | 1,
    private readonly onState: (state: ShooterVoiceState, error?: string) => void,
  ) {
    this.audio.autoplay = true;
    this.unsubscribe = client.onVoiceSignal((signal) => {
      this.signaling = this.signaling.then(() => this.receive(signal)).catch((error: unknown) => {
        this.onState(this.enabled ? "connecting" : "off", error instanceof Error ? error.message : String(error));
      });
    });
  }

  async enable() {
    if (this.enabled || this.closed) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      throw new Error("This browser does not support microphone voice chat.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (this.closed) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    this.stream = stream;
    this.enabled = true;
    try {
      this.openConnection();
      this.onState("connecting");
      this.client.sendVoiceSignal({ type: "ready" });
      if (this.seat === 0 && this.remoteReady) await this.offer();
    } catch (error) {
      this.enabled = false;
      this.closeConnection();
      throw error;
    }
  }

  disable() {
    if (!this.enabled) return;
    this.client.sendVoiceSignal({ type: "hangup" });
    this.enabled = false;
    this.closeConnection();
    this.onState("off");
  }

  close() {
    if (this.closed) return;
    if (this.enabled) this.client.sendVoiceSignal({ type: "hangup" });
    this.enabled = false;
    this.closeConnection();
    this.closed = true;
    this.unsubscribe();
    this.audio.srcObject = null;
  }

  private openConnection() {
    const connection = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    this.connection = connection;
    if (this.stream) {
      for (const track of this.stream.getTracks()) connection.addTrack(track, this.stream);
    }
    connection.onicecandidate = (event) => {
      if (event.candidate) {
        this.client.sendVoiceSignal({
          type: "candidate",
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
            usernameFragment: event.candidate.usernameFragment,
          },
        });
      }
    };
    connection.ontrack = (event) => {
      this.audio.srcObject = event.streams[0] ?? null;
      void this.audio.play().catch((error: unknown) => {
        this.onState("connecting", error instanceof Error ? error.message : String(error));
      });
    };
    connection.onconnectionstatechange = () => {
      if (this.connection !== connection || !this.enabled) return;
      if (connection.connectionState === "connected") this.onState("on");
      else if (connection.connectionState === "failed") {
        this.onState("connecting", "Voice connection failed; this network may require a TURN relay.");
      } else if (connection.connectionState === "disconnected") this.onState("connecting");
    };
  }

  private async receive(signal: ShooterVoiceSignal) {
    if (signal.type === "ready") {
      this.remoteReady = true;
      if (this.enabled && this.seat === 0) await this.offer();
      return;
    }
    if (signal.type === "hangup") {
      this.closePeerConnection();
      this.remoteReady = false;
      if (this.enabled) {
        this.openConnection();
        this.onState("connecting");
        this.client.sendVoiceSignal({ type: "ready" });
      } else {
        this.closeConnection();
      }
      return;
    }
    if (!this.enabled || !this.connection) return;

    if (signal.type === "candidate") {
      if (this.connection.remoteDescription) await this.connection.addIceCandidate(signal.candidate);
      else this.pendingCandidates.push(signal.candidate);
      return;
    }

    await this.connection.setRemoteDescription(signal.description);
    for (const candidate of this.pendingCandidates) await this.connection.addIceCandidate(candidate);
    this.pendingCandidates = [];
    if (signal.description.type === "offer" && this.seat === 1) {
      const answer = await this.connection.createAnswer();
      await this.connection.setLocalDescription(answer);
      this.client.sendVoiceSignal({
        type: "description",
        description: { type: "answer", sdp: answer.sdp ?? "" },
      });
    }
  }

  private async offer() {
    if (!this.enabled || !this.connection || !this.remoteReady || this.connection.localDescription) return;
    const offer = await this.connection.createOffer();
    await this.connection.setLocalDescription(offer);
    this.client.sendVoiceSignal({
      type: "description",
      description: { type: "offer", sdp: offer.sdp ?? "" },
    });
  }

  private closeConnection() {
    this.closePeerConnection();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.remoteReady = false;
  }

  private closePeerConnection() {
    this.connection?.close();
    this.connection = null;
    this.pendingCandidates = [];
    this.audio.srcObject = null;
  }
}
