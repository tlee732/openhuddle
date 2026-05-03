// Integration tests against a real HTTP server + WSGateway + Session + EventLog.
// One server per test (cheap; localhost ports are negligible).

import { test } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { WebSocket } from "ws";
import {
  startTestServer,
  connectClient,
  joinClient,
} from "./helpers.ts";

interface DirectError { type: "error"; reason: string }
interface Joined { type: "joined"; connection_id: string; current_participants: { connection_id: string; nickname: string }[] }
interface ReplayComplete { type: "replay_complete"; head_seq: number }
interface HumanMessage { type: "human_message"; seq: number; ts: number; nickname: string; content: string; connection_id: string }
interface ParticipantJoined { type: "participant_joined"; seq: number; nickname: string; connection_id: string }
interface ParticipantLeft { type: "participant_left"; seq: number; nickname: string; connection_id: string }

const isError = (e: unknown): e is DirectError => (e as { type?: string })?.type === "error";

// === auth boundary ===

test("ws #12: invalid token rejected with HTTP 401 at upgrade", async () => {
  const h = await startTestServer();
  try {
    // Use a raw HTTP upgrade request so we can read the status code, instead of
    // relying on the WebSocket client which obscures it.
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: "localhost",
          port: h.port,
          path: "/ws?token=wrong",
          method: "GET",
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        },
        (res) => resolve(res.statusCode ?? 0),
      );
      req.on("error", reject);
      req.on("upgrade", () => reject(new Error("upgrade should have been rejected")));
      req.end();
    });
    assert.equal(status, 401, "auth failure must surface as HTTP 401, not silent destroy");
  } finally {
    await h.cleanup();
  }
});

test("ws: wrong path on upgrade rejected with HTTP 404", async () => {
  const h = await startTestServer();
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: "localhost",
          port: h.port,
          path: "/not-the-ws-path",
          method: "GET",
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        },
        (res) => resolve(res.statusCode ?? 0),
      );
      req.on("error", reject);
      req.on("upgrade", () => reject(new Error("should not upgrade on wrong path")));
      req.end();
    });
    assert.equal(status, 404);
  } finally {
    await h.cleanup();
  }
});

// === dispatch error paths (Test #11 from M1 plan, expanded) ===

test("ws-dispatch: invalid JSON returns invalid_json error", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.ws.send("not json");
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "invalid_json");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: cmd is not a string returns invalid_command", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ cmd: 42 });
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "invalid_command");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: missing cmd field returns invalid_command", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ foo: "bar" });
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "invalid_command");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: send_message before join returns not_joined", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ cmd: "send_message", content: "hi" });
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "not_joined");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: join with invalid nickname returns invalid_nickname", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ cmd: "join", nickname: "" });
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "invalid_nickname");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: join with reserved nickname returns invalid_nickname", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ cmd: "join", nickname: "claude" });
      const err = (await c.waitFor(isError)) as DirectError;
      assert.equal(err.reason, "invalid_nickname");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: empty content returns empty_message", async () => {
  const h = await startTestServer();
  try {
    const c = await joinClient(h.port, h.token, "alice");
    try {
      c.send({ cmd: "send_message", content: "   " });
      const err = (await c.waitFor((e) => isError(e) && (e as DirectError).reason === "empty_message")) as DirectError;
      assert.equal(err.reason, "empty_message");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: oversize content returns message_too_long", async () => {
  const h = await startTestServer();
  try {
    const c = await joinClient(h.port, h.token, "alice");
    try {
      c.send({ cmd: "send_message", content: "a".repeat(8001) });
      const err = (await c.waitFor((e) => isError(e) && (e as DirectError).reason === "message_too_long")) as DirectError;
      assert.equal(err.reason, "message_too_long");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: second join on same connection returns already_joined", async () => {
  const h = await startTestServer();
  try {
    const c = await joinClient(h.port, h.token, "alice");
    try {
      c.send({ cmd: "join", nickname: "alice2" });
      const err = (await c.waitFor((e) => isError(e) && (e as DirectError).reason === "already_joined")) as DirectError;
      assert.equal(err.reason, "already_joined");
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws-dispatch: second client joining with taken nickname returns nickname_taken", async () => {
  const h = await startTestServer();
  try {
    const a = await joinClient(h.port, h.token, "alice");
    const b = await connectClient(h.port, h.token);
    try {
      b.send({ cmd: "join", nickname: "alice" });
      const err = (await b.waitFor((e) => isError(e) && (e as DirectError).reason === "nickname_taken")) as DirectError;
      assert.equal(err.reason, "nickname_taken");
    } finally {
      await b.close();
      await a.close();
    }
  } finally {
    await h.cleanup();
  }
});

// === core flows (test #13 + #14 from the M1 plan) ===

test("ws #13: join handshake delivers joined → replay → replay_complete in order", async () => {
  const h = await startTestServer();
  try {
    const c = await connectClient(h.port, h.token);
    try {
      c.send({ cmd: "join", nickname: "alice" });
      // wait for replay_complete, then inspect ordering
      await c.waitFor((e) => (e as { type?: string }).type === "replay_complete");
      const types = c.received.map((e) => (e as { type?: string }).type);
      const joinedAt = types.indexOf("joined");
      const replayCompleteAt = types.indexOf("replay_complete");
      assert.notEqual(joinedAt, -1, "joined must arrive");
      assert.notEqual(replayCompleteAt, -1, "replay_complete must arrive");
      assert.ok(joinedAt < replayCompleteAt, "joined must arrive before replay_complete");
      // The session_created event (seq 0) must be in the replay window between them
      const sessionCreatedAt = c.received.findIndex(
        (e) => (e as { type?: string }).type === "session_created",
      );
      assert.notEqual(sessionCreatedAt, -1, "session_created must be replayed");
      assert.ok(
        sessionCreatedAt > joinedAt && sessionCreatedAt < replayCompleteAt,
        "replay events must arrive between joined and replay_complete",
      );
    } finally {
      await c.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws #14: two clients see each other's messages with matching seq + content", async () => {
  const h = await startTestServer();
  try {
    const a = await joinClient(h.port, h.token, "alice");
    const b = await joinClient(h.port, h.token, "bob");
    try {
      a.send({ cmd: "send_message", content: "hello from alice" });
      const aMsgInB = (await b.waitFor(
        (e) => (e as { type?: string }).type === "human_message"
          && (e as HumanMessage).content === "hello from alice",
      )) as HumanMessage;
      const aMsgInA = (await a.waitFor(
        (e) => (e as { type?: string }).type === "human_message"
          && (e as HumanMessage).content === "hello from alice",
      )) as HumanMessage;
      assert.equal(aMsgInA.seq, aMsgInB.seq, "both clients see the same seq");
      assert.equal(aMsgInB.nickname, "alice");
    } finally {
      await b.close();
      await a.close();
    }
  } finally {
    await h.cleanup();
  }
});

test("ws: participant_left broadcast on close (no ghost participants)", async () => {
  const h = await startTestServer();
  try {
    const a = await joinClient(h.port, h.token, "alice");
    const b = await joinClient(h.port, h.token, "bob");
    try {
      await a.close(); // alice disconnects
      const left = (await b.waitFor(
        (e) => (e as { type?: string }).type === "participant_left"
          && (e as ParticipantLeft).nickname === "alice",
      )) as ParticipantLeft;
      assert.equal(left.nickname, "alice");
      assert.equal(h.session.hasNickname("alice"), false, "session must drop alice on close");
    } finally {
      await b.close();
    }
  } finally {
    await h.cleanup();
  }
});
