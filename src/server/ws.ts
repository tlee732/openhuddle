// WebSocket gateway. Mounts on the existing HTTP server's `upgrade` event.
//
// Protocol:
//   - URL: ws://host:port/ws?token=<token>
//   - First message must be { cmd: "join", nickname, last_seq? }
//   - Subsequent: send_message, typing
//
// Token validation happens on upgrade (before handshake completes).
// Nickname uniqueness enforced before joining; client retries with a new name.

import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import type { Session, Subscriber } from "./session.js";
import { isValidNickname, type Command } from "../protocol/commands.js";
import type { DirectEvent, Event } from "../protocol/events.js";
import { newConnectionId } from "../shared/ids.js";

export interface WSGatewayOptions {
  httpServer: Server;
  session: Session;
  path?: string;
}

// Per-connection state. Discriminated so non-join commands can rely on
// `nickname` being present at the type level rather than via runtime null checks.
type ConnState =
  | { phase: "pre_join" }
  | { phase: "joined"; nickname: string };

function decodeRawMessage(raw: RawData): string {
  // ws.RawData = Buffer | ArrayBuffer | Buffer[]. Buffer[].toString() joins
  // with commas (invalid JSON), so handle each shape explicitly.
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  return Buffer.from(raw).toString("utf8");
}

export class WSGateway {
  private wss: WebSocketServer;
  private path: string;
  // Tracks every active connection's "close handler finished" promise so that
  // shutdown / test cleanup can wait for them before dropping the EventLog
  // handle. Without this, `await client.close()` returns when the *client*'s WS
  // is closed, but the server-side close handler (which writes participant_left)
  // may still be pending — closing the log first produces EBADF and a lost event.
  private pendingCloses = new Set<Promise<void>>();
  private activeSockets = new Set<WebSocket>();

  constructor(private opts: WSGatewayOptions) {
    this.wss = new WebSocketServer({ noServer: true });
    this.path = opts.path ?? "/ws";

    opts.httpServer.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  // Wait for every active connection to finish closing (and its close handler
  // to flush its participant_left write). Pass forceClose=true at server shutdown
  // to actively close idle connections; tests typically close clients first and
  // then call drain() with no force.
  async drain(opts: { forceClose?: boolean } = {}): Promise<void> {
    if (opts.forceClose) {
      for (const ws of this.activeSockets) {
        if (ws.readyState !== WebSocket.CLOSED) {
          ws.close(1001, "server shutdown");
        }
      }
    }
    while (this.pendingCloses.size > 0) {
      await Promise.all([...this.pendingCloses]);
    }
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== this.path) {
      // Surface a status to the client instead of silently destroying — symmetric
      // with the auth-failure path below.
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const token = url.searchParams.get("token");
    if (token !== this.opts.session.token) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
  }

  private onConnection(ws: WebSocket): void {
    const connection_id = newConnectionId();
    let state: ConnState = { phase: "pre_join" };

    this.activeSockets.add(ws);
    let resolveClose!: () => void;
    const closeFinished = new Promise<void>((r) => { resolveClose = r; });
    this.pendingCloses.add(closeFinished);
    closeFinished.finally(() => this.pendingCloses.delete(closeFinished));

    const subscriber: Subscriber = {
      send: (event: Event) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(event));
        }
      },
    };

    const sendDirect = (event: DirectEvent): void => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event));
      }
    };

    ws.on("message", async (raw: RawData) => {
      let msg: unknown;
      try {
        msg = JSON.parse(decodeRawMessage(raw));
      } catch {
        sendDirect({ type: "error", reason: "invalid_json" });
        return;
      }
      if (typeof msg !== "object" || msg === null || typeof (msg as { cmd?: unknown }).cmd !== "string") {
        sendDirect({ type: "error", reason: "invalid_command" });
        return;
      }
      try {
        state = await this.dispatch(msg as Command, connection_id, subscriber, sendDirect, state);
      } catch (e) {
        sendDirect({ type: "error", reason: "internal_error" });
        console.error("ws dispatch error:", e);
      }
    });

    ws.on("close", async () => {
      try {
        if (state.phase === "joined") {
          const p = this.opts.session.removeParticipant(connection_id);
          if (p) {
            try {
              await this.opts.session.appendAndBroadcast({
                type: "participant_left",
                connection_id: p.connection_id,
                nickname: p.nickname,
              });
            } catch (e) {
              // Disk failure during shutdown leaves a ghost participant on other
              // clients' sidebars — surface loudly so it's visible in logs.
              console.error(`openhuddle: failed to log participant_left for ${p.connection_id}:`, e);
            }
          }
        }
      } finally {
        this.activeSockets.delete(ws);
        resolveClose();
      }
    });
  }

  private async dispatch(
    cmd: Command,
    connection_id: string,
    subscriber: Subscriber,
    sendDirect: (e: DirectEvent) => void,
    state: ConnState,
  ): Promise<ConnState> {
    const { session } = this.opts;

    if (cmd.cmd === "join") {
      if (state.phase === "joined") {
        sendDirect({ type: "error", reason: "already_joined" });
        return state;
      }
      if (!isValidNickname(cmd.nickname)) {
        sendDirect({ type: "error", reason: "invalid_nickname" });
        return state;
      }
      const trimmed = cmd.nickname.trim();
      if (session.hasNickname(trimmed)) {
        sendDirect({ type: "error", reason: "nickname_taken" });
        return state;
      }
      // Synchronous from here through replay_complete — no awaits — so no other
      // appendAndBroadcast can interleave a new event into this client's replay.
      session.addParticipant(connection_id, trimmed, subscriber);
      const fromSeq = cmd.last_seq !== undefined ? cmd.last_seq + 1 : 0;
      sendDirect({
        type: "joined",
        connection_id,
        current_participants: session.snapshotParticipants(),
      });
      for (const ev of session.eventsFrom(fromSeq)) {
        subscriber.send(ev);
      }
      sendDirect({
        type: "replay_complete",
        head_seq: session.headSeq(),
      });
      await session.appendAndBroadcast({
        type: "participant_joined",
        connection_id,
        nickname: trimmed,
      });
      return { phase: "joined", nickname: trimmed };
    }

    if (state.phase === "pre_join") {
      sendDirect({ type: "error", reason: "not_joined" });
      return state;
    }

    if (cmd.cmd === "send_message") {
      if (typeof cmd.content !== "string" || cmd.content.trim().length === 0) {
        sendDirect({ type: "error", reason: "empty_message" });
        return state;
      }
      const MAX_LEN = 8000;
      if (cmd.content.length > MAX_LEN) {
        sendDirect({ type: "error", reason: "message_too_long" });
        return state;
      }
      await session.appendAndBroadcast({
        type: "human_message",
        connection_id,
        nickname: state.nickname,
        content: cmd.content,
      });
      return state;
    }

    if (cmd.cmd === "typing") {
      session.broadcastEphemeral({
        type: "typing",
        connection_id,
        nickname: state.nickname,
        started: Boolean(cmd.started),
        ts: Date.now(),
      });
      return state;
    }

    sendDirect({ type: "error", reason: "unknown_command" });
    return state;
  }
}
