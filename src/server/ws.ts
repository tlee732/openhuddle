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
import { WebSocketServer, WebSocket } from "ws";
import type { Session, Subscriber } from "./session.js";
import { isValidNickname, type Command } from "../protocol/commands.js";
import type { DirectEvent, Event } from "../protocol/events.js";
import { newConnectionId } from "../shared/ids.js";

export interface WSGatewayOptions {
  httpServer: Server;
  session: Session;
  path?: string;
}

export class WSGateway {
  private wss: WebSocketServer;
  private path: string;

  constructor(private opts: WSGatewayOptions) {
    this.wss = new WebSocketServer({ noServer: true });
    this.path = opts.path ?? "/ws";

    opts.httpServer.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== this.path) {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get("token");
    if (token !== this.opts.session.token) {
      // Reject before completing handshake. 4001 is reserved for app-level auth failure.
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
  }

  private onConnection(ws: WebSocket): void {
    const connection_id = newConnectionId();
    let nickname: string | null = null;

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

    ws.on("message", async (raw) => {
      let msg: unknown;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        sendDirect({ type: "error", reason: "invalid_json" });
        return;
      }
      if (typeof msg !== "object" || msg === null || typeof (msg as { cmd?: unknown }).cmd !== "string") {
        sendDirect({ type: "error", reason: "invalid_command" });
        return;
      }
      try {
        await this.dispatch(msg as Command, connection_id, subscriber, sendDirect, {
          get nickname() { return nickname; },
          set nickname(n: string | null) { nickname = n; },
        });
      } catch (e) {
        sendDirect({ type: "error", reason: "internal_error" });
        console.error("ws dispatch error:", e);
      }
    });

    ws.on("close", async () => {
      if (nickname !== null) {
        const p = this.opts.session.removeParticipant(connection_id);
        if (p) {
          try {
            await this.opts.session.appendAndBroadcast({
              type: "participant_left",
              connection_id: p.connection_id,
              nickname: p.nickname,
            });
          } catch (e) {
            console.error("failed to log participant_left:", e);
          }
        }
      }
    });
  }

  private async dispatch(
    cmd: Command,
    connection_id: string,
    subscriber: Subscriber,
    sendDirect: (e: DirectEvent) => void,
    state: { nickname: string | null },
  ): Promise<void> {
    const { session } = this.opts;

    if (cmd.cmd === "join") {
      if (state.nickname !== null) {
        sendDirect({ type: "error", reason: "already_joined" });
        return;
      }
      if (!isValidNickname(cmd.nickname)) {
        sendDirect({ type: "error", reason: "invalid_nickname" });
        return;
      }
      const trimmed = cmd.nickname.trim();
      if (session.hasNickname(trimmed)) {
        sendDirect({ type: "error", reason: "nickname_taken" });
        return;
      }
      // Synchronous from here through replay_complete — no awaits, so no events
      // can be appended-and-broadcast in the meantime. The participant_joined
      // append happens after, and is delivered via the normal broadcast path.
      session.addParticipant(connection_id, trimmed, subscriber);
      state.nickname = trimmed;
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
      return;
    }

    if (state.nickname === null) {
      sendDirect({ type: "error", reason: "not_joined" });
      return;
    }

    if (cmd.cmd === "send_message") {
      if (typeof cmd.content !== "string" || cmd.content.trim().length === 0) {
        sendDirect({ type: "error", reason: "empty_message" });
        return;
      }
      const MAX_LEN = 8000;
      if (cmd.content.length > MAX_LEN) {
        sendDirect({ type: "error", reason: "message_too_long" });
        return;
      }
      await session.appendAndBroadcast({
        type: "human_message",
        connection_id,
        nickname: state.nickname,
        content: cmd.content,
      });
      return;
    }

    if (cmd.cmd === "typing") {
      session.broadcastEphemeral({
        type: "typing",
        connection_id,
        nickname: state.nickname,
        started: Boolean(cmd.started),
        ts: Date.now(),
      });
      return;
    }

    sendDirect({ type: "error", reason: "unknown_command" });
  }
}
