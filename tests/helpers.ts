import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server as HttpServer } from "node:http";
import { WebSocket, type RawData } from "ws";
import { EventLog } from "../src/server/event-log.ts";
import { Session } from "../src/server/session.ts";
import { WSGateway } from "../src/server/ws.ts";

export interface TempDir {
  path: string;
  cleanup: () => void;
}

export function tempDir(): TempDir {
  const path = mkdtempSync(join(tmpdir(), "openhuddle-test-"));
  return {
    path,
    cleanup: (): void => {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch {
        // best effort
      }
    },
  };
}

export async function waitFor(
  predicate: () => boolean,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? 1000;
  const intervalMs = opts.intervalMs ?? 10;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor: predicate did not become true within ${timeoutMs}ms`);
}

export interface ServerHarness {
  port: number;
  token: string;
  session: Session;
  cleanup: () => Promise<void>;
}

export async function startTestServer(): Promise<ServerHarness> {
  const dir = tempDir();
  const log = new EventLog(join(dir.path, "events.jsonl"));
  await log.open();
  const token = "test-token-" + Math.random().toString(36).slice(2);
  const session = new Session({
    sessionId: "test",
    workspace: "/w",
    artifact: "/a/artifact.md",
    token,
    log,
  });
  await session.appendSessionCreated();

  const httpServer: HttpServer = createServer();
  const gateway = new WSGateway({ httpServer, session });
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const address = httpServer.address();
  if (!address || typeof address === "string") throw new Error("no port");

  return {
    port: address.port,
    token,
    session,
    cleanup: async (): Promise<void> => {
      // Force-close any still-open WS connections, wait for their close
      // handlers to flush participant_left writes, then drain the log queue,
      // then close the log handle.
      await gateway.drain({ forceClose: true });
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await session.drain();
      await log.close();
      dir.cleanup();
    },
  };
}

export interface WSClientHandle {
  ws: WebSocket;
  received: unknown[];
  send: (cmd: unknown) => void;
  waitFor: (predicate: (ev: unknown) => boolean, timeoutMs?: number) => Promise<unknown>;
  close: () => Promise<void>;
}

export async function connectClient(port: number, token: string): Promise<WSClientHandle> {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=${encodeURIComponent(token)}`);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const received: unknown[] = [];
  ws.on("message", (raw: RawData) => {
    const text = Buffer.isBuffer(raw)
      ? raw.toString("utf8")
      : Array.isArray(raw)
      ? Buffer.concat(raw).toString("utf8")
      : Buffer.from(raw).toString("utf8");
    try {
      received.push(JSON.parse(text));
    } catch {
      received.push({ __unparseable: text });
    }
  });
  return {
    ws,
    received,
    send: (cmd) => ws.send(typeof cmd === "string" ? cmd : JSON.stringify(cmd)),
    waitFor: async (predicate, timeoutMs = 1000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = received.find(predicate);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`connectClient.waitFor: timeout after ${timeoutMs}ms; received=${JSON.stringify(received)}`);
    },
    close: () => new Promise<void>((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      ws.once("close", () => resolve());
      ws.close();
    }),
  };
}

export async function joinClient(
  port: number,
  token: string,
  nickname: string,
  last_seq?: number,
): Promise<WSClientHandle> {
  const c = await connectClient(port, token);
  c.send({ cmd: "join", nickname, ...(last_seq !== undefined ? { last_seq } : {}) });
  await c.waitFor((e) => (e as { type?: string }).type === "replay_complete");
  return c;
}
