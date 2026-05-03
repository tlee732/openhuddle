// Minimal typed WebSocket wrapper.
// M1b: auto-reconnect on close (no backoff yet, no last_seq replay-from-storage).
// M1d: polished reconnect with backoff + replay.

import type { Command, Event } from "../types";

export type WSStatus = "connecting" | "open" | "closed";

export interface WSClient {
  send(cmd: Command): void;
  close(): void;
  onEvent(handler: (e: Event) => void): () => void;
  onStatus(handler: (s: WSStatus) => void): () => void;
}

export interface WSClientOptions {
  url: string;
  reconnect?: boolean;
  reconnectDelayMs?: number;
}

export function createWSClient(opts: WSClientOptions): WSClient {
  const eventHandlers = new Set<(e: Event) => void>();
  const statusHandlers = new Set<(s: WSStatus) => void>();
  let ws: WebSocket | null = null;
  let intentionallyClosed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const reconnectDelay = opts.reconnectDelayMs ?? 1000;
  const reconnectEnabled = opts.reconnect ?? true;

  const setStatus = (s: WSStatus): void => {
    for (const h of statusHandlers) h(s);
  };

  const connect = (): void => {
    if (intentionallyClosed) return;
    setStatus("connecting");
    ws = new WebSocket(opts.url);
    ws.addEventListener("open", () => setStatus("open"));
    ws.addEventListener("message", (e) => {
      let parsed: Event;
      try {
        parsed = JSON.parse(typeof e.data === "string" ? e.data : "") as Event;
      } catch {
        console.warn("openhuddle: failed to parse server event:", e.data);
        return;
      }
      for (const h of eventHandlers) h(parsed);
    });
    ws.addEventListener("close", () => {
      ws = null;
      setStatus("closed");
      if (intentionallyClosed) return;
      if (reconnectEnabled) {
        reconnectTimer = setTimeout(connect, reconnectDelay);
      }
    });
    ws.addEventListener("error", () => {
      // close handler runs after error and drives reconnect
    });
  };

  connect();

  return {
    send(cmd: Command): void {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(cmd));
      } else {
        console.warn("openhuddle: send called while socket is not open");
      }
    },
    close(): void {
      intentionallyClosed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) ws.close();
    },
    onEvent(handler) {
      eventHandlers.add(handler);
      return (): void => { eventHandlers.delete(handler); };
    },
    onStatus(handler) {
      statusHandlers.add(handler);
      return (): void => { statusHandlers.delete(handler); };
    },
  };
}
