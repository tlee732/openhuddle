// React hook owning the WS client lifecycle. State logic lives in
// sessionReducer.ts so it's testable independently of React.

import { useCallback, useEffect, useReducer, useRef } from "react";
import { createWSClient, type WSClient } from "../lib/wsClient";
import {
  initialSessionState,
  sessionReducer,
  type SessionState,
} from "./sessionReducer";

function buildWsUrl(token: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export interface UseSessionResult {
  state: SessionState;
  sendJoin: (nickname: string) => void;
  sendMessage: (content: string) => void;
  sendTyping: (started: boolean) => void;
  cancelAgentTask: (task_id: string) => void;
  clearAgentError: () => void;
}

export function useSession(token: string | null): UseSessionResult {
  const [state, dispatch] = useReducer(sessionReducer, initialSessionState);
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

  const cancelAgentTask = useCallback((task_id: string): void => {
    clientRef.current?.send({ cmd: "cancel_agent_task", task_id });
  }, []);

  const clearAgentError = useCallback((): void => {
    dispatch({ type: "clear_agent_error" });
  }, []);

  return { state, sendJoin, sendMessage, sendTyping, cancelAgentTask, clearAgentError };
}
