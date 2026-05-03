// Integration tests that span the WS gateway + Session + EventLog.
// One server per test (cheap; ports are random).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { WebSocket } from "ws";
import { EventLog } from "../src/server/event-log.ts";
import { Session } from "../src/server/session.ts";
import { WSGateway } from "../src/server/ws.ts";
import { tempDir } from "./helpers.ts";

interface ServerHarness {
  port: number;
  token: string;
  session: Session;
  cleanup: () => Promise<void>;
}

async function startServer(): Promise<ServerHarness> {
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
  // gateway attaches its own upgrade listener
  // eslint-disable-next-line no-new
  new WSGateway({ httpServer, session });
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const address = httpServer.address();
  if (!address || typeof address === "string") throw new Error("no port");

  return {
    port: address.port,
    token,
    session,
    cleanup: async (): Promise<void> => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await log.close();
      dir.cleanup();
    },
  };
}

test("ws #12: invalid token rejected at upgrade", async () => {
  const h = await startServer();
  try {
    const ws = new WebSocket(`ws://localhost:${h.port}/ws?token=wrong`);
    const result = await new Promise<"closed" | "errored" | "opened">((resolve) => {
      const timer = setTimeout(() => resolve("opened"), 1000);
      ws.on("open", () => { clearTimeout(timer); resolve("opened"); });
      ws.on("error", () => { clearTimeout(timer); resolve("errored"); });
      ws.on("close", () => { clearTimeout(timer); resolve("closed"); });
    });
    assert.notEqual(result, "opened", "connection should not have been accepted");
  } finally {
    await h.cleanup();
  }
});
