import { getToken, SERVER } from "../account/api";
import type { ShooterInput, ShooterMapId, ShooterSnapshot } from "./shooter";
import type { ShooterClientState, ShooterMatchInfo, ShooterSession } from "./shooterTypes";
export type { ShooterClientState, ShooterMatchInfo, ShooterSession } from "./shooterTypes";

export class ShooterClient implements ShooterSession {
  state: ShooterClientState = { kind: "connecting" };
  match: ShooterMatchInfo | null = null;
  snapshot: ShooterSnapshot | null = null;
  opponentConnected = true;
  opponentGraceUntil = 0;
  private ws: WebSocket | null = null;
  private closed = false;
  private generation = 0;
  private wantQueue = false;
  private selectedMap: ShooterMapId = "frontline";
  private retries = 0;

  constructor(private onChange: () => void) {}

  private setState(state: ShooterClientState) {
    this.state = state;
    this.onChange();
  }

  private send(message: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  connect() {
    this.closed = false;
    if (this.ws && this.ws.readyState !== WebSocket.CLOSED) return;
    const generation = ++this.generation;
    const ws = new WebSocket(SERVER.replace(/^http/, "ws") + "/ws/shooter");
    this.ws = ws;
    ws.onopen = () => {
      if (this.closed || generation !== this.generation) return;
      this.retries = 0;
      ws.send(JSON.stringify({ t: "hello", token: getToken() }));
    };
    ws.onmessage = (event) => {
      if (this.closed || generation !== this.generation) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.closed || generation !== this.generation) return;
      if (this.ws === ws) this.ws = null;
      if (this.retries++ < 10) {
        this.setState({ kind: this.wantQueue ? "connecting" : this.match ? "playing" : "connecting" });
        window.setTimeout(() => {
          if (!this.closed && generation === this.generation) this.connect();
        }, 1000 + this.retries * 500);
      } else {
        this.setState({ kind: "error", message: `Lost the connection to the battle server at ${SERVER}.` });
      }
    };
    ws.onerror = () => undefined;
  }

  private onMessage(msg: Record<string, unknown>) {
    switch (msg.t) {
      case "welcome":
        if (this.wantQueue) this.send({ t: "queue", mapId: this.selectedMap });
        else if (!this.match) this.setState({ kind: "selecting" });
        return;
      case "queued":
        this.setState({
          kind: "searching",
          waiting: typeof msg.waiting === "number" ? msg.waiting : 1,
          since: this.state.kind === "searching" ? this.state.since : Date.now(),
        });
        return;
      case "cancelled":
        return;
      case "match": {
        if (
          typeof msg.id !== "string" ||
          (msg.seat !== 0 && msg.seat !== 1) ||
          typeof msg.mapId !== "string" ||
          typeof msg.opponent !== "string" ||
          !msg.snapshot
        ) return;
        this.match = { id: msg.id, seat: msg.seat, mapId: msg.mapId as ShooterMapId, opponent: msg.opponent, connected: msg.connected === true };
        this.opponentConnected = msg.connected === true;
        this.opponentGraceUntil = 0;
        this.snapshot = msg.snapshot as ShooterSnapshot;
        this.wantQueue = false;
        this.setState(msg.rejoin === true ? { kind: "playing" } : { kind: "found", opponent: msg.opponent });
        return;
      }
      case "ready":
        return;
      case "state":
        if (msg.snapshot) {
          this.snapshot = msg.snapshot as ShooterSnapshot;
          this.onChange();
        }
        return;
      case "opponent":
        this.opponentConnected = msg.connected === true;
        this.opponentGraceUntil = this.opponentConnected
          ? 0
          : Date.now() + (typeof msg.graceMs === "number" ? msg.graceMs : 0);
        this.onChange();
        return;
      case "over": {
        if (msg.snapshot) this.snapshot = msg.snapshot as ShooterSnapshot;
        const winner = this.snapshot?.result?.winner ?? -1;
        const reason = this.snapshot?.result?.reason ?? "disconnect";
        const candidate = msg.reward && typeof msg.reward === "object" ? (msg.reward as Record<string, unknown>) : null;
        const outcome = candidate?.outcome;
        const validOutcome = outcome === "win" || outcome === "loss" || outcome === "draw";
        const reward =
          candidate &&
          validOutcome &&
          typeof candidate.points === "number" &&
          Number.isInteger(candidate.points) &&
          typeof candidate.xp === "number" &&
          Number.isInteger(candidate.xp)
            ? {
                outcome: outcome as "win" | "loss" | "draw",
                points: candidate.points,
                xp: candidate.xp,
                note: typeof candidate.note === "string" ? candidate.note : null,
              }
            : null;
        this.setState({ kind: "over", winner, reason, reward, progressionError: msg.progressionError === true });
        return;
      }
      case "error":
        this.setState({ kind: "error", message: typeof msg.msg === "string" ? msg.msg : "The battle server rejected the request." });
        if (msg.code === "replaced" || msg.code === "auth") this.closed = true;
        return;
    }
  }

  queue(mapId: ShooterMapId) {
    this.selectedMap = mapId;
    this.wantQueue = true;
    this.match = null;
    this.snapshot = null;
    this.setState({ kind: "searching", waiting: 1, since: Date.now() });
    this.send({ t: "queue", mapId });
  }

  ready() {
    this.send({ t: "ready" });
    this.setState({ kind: "playing" });
  }

  input(input: ShooterInput) {
    this.send({ t: "input", input });
  }

  cancel() {
    this.wantQueue = false;
    this.send({ t: "cancel" });
    this.setState({ kind: "selecting" });
  }

  leave() {
    this.wantQueue = false;
    this.send({ t: "leave" });
  }

  close() {
    this.closed = true;
    this.generation++;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
