// Pure reducer for the openhuddle session UI state. Exported so it can be
// unit-tested with node --test (no React / no DOM dependency).

import type { Event, Participant, PersistentEvent } from "../types";
import type { WSStatus } from "../lib/wsClient";

export interface SessionState {
  status: WSStatus;
  joined: boolean;
  myConnectionId: string | null;
  myNickname: string | null;
  events: PersistentEvent[];
  participants: Participant[];
  joinError: string | null;
  composerError: string | null;
  replayComplete: boolean;
  lastSeq: number;
  // connection_id -> nickname for everyone currently typing (excluding self).
  typingByConnId: Record<string, string>;
}

export type SessionAction =
  | { type: "status"; status: WSStatus }
  | { type: "event"; event: Event }
  | { type: "join_attempt"; nickname: string }
  | { type: "clear_composer_error" };

export const initialSessionState: SessionState = {
  status: "connecting",
  joined: false,
  myConnectionId: null,
  myNickname: null,
  events: [],
  participants: [],
  joinError: null,
  composerError: null,
  replayComplete: false,
  lastSeq: -1,
  typingByConnId: {},
};

const COMPOSER_ERROR_REASONS = new Set(["empty_message", "message_too_long"]);

function omitKey<T extends Record<string, unknown>>(obj: T, key: string): T {
  if (!(key in obj)) return obj;
  const { [key]: _removed, ...rest } = obj;
  void _removed;
  return rest as T;
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  if (action.type === "status") return { ...state, status: action.status };
  if (action.type === "join_attempt") return { ...state, joinError: null, myNickname: action.nickname };
  if (action.type === "clear_composer_error") return { ...state, composerError: null };

  const e = action.event;
  switch (e.type) {
    case "joined":
      return {
        ...state,
        joined: true,
        joinError: null,
        myConnectionId: e.connection_id,
        participants: e.current_participants,
      };
    case "replay_complete":
      return { ...state, replayComplete: true };
    case "error":
      if (!state.joined) return { ...state, joinError: e.reason };
      if (COMPOSER_ERROR_REASONS.has(e.reason)) return { ...state, composerError: e.reason };
      return state;
    case "session_created":
    case "human_message":
      return { ...state, events: [...state.events, e], lastSeq: e.seq };
    case "participant_joined": {
      // Idempotent: the server's `joined` snapshot + the replayed
      // participant_joined events overlap for everyone currently online,
      // so the same connection_id can arrive twice. Snapshot seeds the list;
      // events are idempotent overlays.
      const exists = state.participants.some((p) => p.connection_id === e.connection_id);
      return {
        ...state,
        events: [...state.events, e],
        participants: exists
          ? state.participants
          : [...state.participants, { connection_id: e.connection_id, nickname: e.nickname }],
        lastSeq: e.seq,
      };
    }
    case "participant_left":
      return {
        ...state,
        events: [...state.events, e],
        participants: state.participants.filter((p) => p.connection_id !== e.connection_id),
        typingByConnId: omitKey(state.typingByConnId, e.connection_id),
        lastSeq: e.seq,
      };
    case "typing": {
      // Exclude self — we shouldn't render "you are typing" to the typer.
      if (e.connection_id === state.myConnectionId) return state;
      if (e.started) {
        return { ...state, typingByConnId: { ...state.typingByConnId, [e.connection_id]: e.nickname } };
      }
      return { ...state, typingByConnId: omitKey(state.typingByConnId, e.connection_id) };
    }
    default:
      return state;
  }
}
