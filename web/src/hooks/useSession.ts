// React hook owning the WS client lifecycle and reducing events into UI state.

import { useCallback, useEffect, useReducer, useRef } from "react";
import { createWSClient, type WSClient, type WSStatus } from "../lib/wsClient";
import type { Event, Participant, PersistentEvent } from "../types";

interface SessionState {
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

type Action =
  | { type: "status"; status: WSStatus }
  | { type: "event"; event: Event }
  | { type: "join_attempt"; nickname: string }
  | { type: "clear_composer_error" };

const initial: SessionState = {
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
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { [key]: _removed, ...rest } = obj;
  return rest as T;
}

function reducer(state: SessionState, action: Action): SessionState {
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
    case "participant_joined":
      return {
        ...state,
        events: [...state.events, e],
        participants: [...state.participants, { connection_id: e.connection_id, nickname: e.nickname }],
        lastSeq: e.seq,
      };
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

function buildWsUrl(token: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export interface UseSessionResult {
  state: SessionState;
  sendJoin: (nickname: string) => void;
  sendMessage: (content: string) => void;
  sendTyping: (started: boolean) => void;
}

export function useSession(token: string | null): UseSessionResult {
  const [state, dispatch] = useReducer(reducer, initial);
  const clientRef = useRef<WSClient | null>(null);

  useEffect(() => {
    if (!token) return;

    const client = createWSClient({ url: buildWsUrl(token) });
    clientRef.current = client;
    const offEvent = client.onEvent((e) => dispatch({ type: "event", event: e }));
    const offStatus = client.onStatus((s) => dispatch({ type: "status", status: s }));

    return (): void => {
      offEvent();
      offStatus();
      client.close();
      clientRef.current = null;
    };
  }, [token]);

  const sendJoin = useCallback((nickname: string): void => {
    dispatch({ type: "join_attempt", nickname });
    clientRef.current?.send({ cmd: "join", nickname });
  }, []);

  const sendMessage = useCallback((content: string): void => {
    dispatch({ type: "clear_composer_error" });
    clientRef.current?.send({ cmd: "send_message", content });
  }, []);

  const sendTyping = useCallback((started: boolean): void => {
    clientRef.current?.send({ cmd: "typing", started });
  }, []);

  return { state, sendJoin, sendMessage, sendTyping };
}
