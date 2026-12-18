import type { ShooterInput, ShooterMapId, ShooterSnapshot } from "./shooter.js";

export type ShooterClientState =
  | { kind: "connecting" }
  | { kind: "selecting" }
  | { kind: "searching"; waiting: number; since: number }
  | { kind: "found"; opponent: string }
  | { kind: "playing" }
  | {
      kind: "over";
      winner: 0 | 1 | -1;
      reason: string;
      reward: { outcome: "win" | "loss" | "draw"; points: number; xp: number; note: string | null } | null;
      progressionError: boolean;
    }
  | { kind: "error"; message: string };

export interface ShooterMatchInfo {
  id: string;
  seat: 0 | 1;
  mapId: ShooterMapId;
  opponent: string;
  connected: boolean;
}

export interface ShooterSession {
  state: ShooterClientState;
  match: ShooterMatchInfo | null;
  snapshot: ShooterSnapshot | null;
  opponentConnected: boolean;
  opponentGraceUntil: number;
  connect(): void;
  ready(): void;
  input(input: ShooterInput): void;
  queue(mapId: ShooterMapId): void;
  cancel(): void;
  leave(): void;
  close(): void;
}

export type ShooterVoiceSignal =
  | { type: "ready" }
  | { type: "hangup" }
  | { type: "description"; description: { type: "offer" | "answer"; sdp: string } }
  | {
      type: "candidate";
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      };
    };
