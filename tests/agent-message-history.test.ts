import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessageHistory } from "../src/agent/messageHistory.ts";
import type { PersistentEvent } from "../src/protocol/events.ts";

function human(seq: number, nickname: string, content: string): PersistentEvent {
  return { type: "human_message", seq, ts: 0, connection_id: "c1", nickname, content };
}

function joined(seq: number, nickname: string): PersistentEvent {
  return { type: "participant_joined", seq, ts: 0, connection_id: "c1", nickname };
}

function left(seq: number, nickname: string): PersistentEvent {
  return { type: "participant_left", seq, ts: 0, connection_id: "c1", nickname };
}

function agent(seq: number, content: string): PersistentEvent {
  return { type: "agent_message_complete", seq, ts: 0, task_id: "t1", content };
}

function cancelled(seq: number, partial?: string): PersistentEvent {
  return {
    type: "agent_task_cancelled",
    seq,
    ts: 0,
    task_id: "t1",
    cancelled_by_nickname: "alice",
    ...(partial ? { partial_content: partial } : {}),
  };
}

test("message-history: human messages get [nickname] prefix", () => {
  const m = buildMessageHistory([human(0, "alice", "hi")]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
  assert.ok(m[0].content.includes("[alice] hi"));
});

test("message-history: consecutive human messages merged into one user turn", () => {
  const m = buildMessageHistory([
    human(0, "alice", "what about oauth?"),
    human(1, "bob", "i prefer cookies"),
  ]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
  assert.ok(m[0].content.includes("[alice]"));
  assert.ok(m[0].content.includes("[bob]"));
});

test("message-history: alternates user/assistant correctly", () => {
  const m = buildMessageHistory([
    human(0, "alice", "q1"),
    agent(1, "a1"),
    human(2, "alice", "q2"),
    agent(3, "a2"),
  ]);
  assert.equal(m.length, 4);
  assert.deepStrictEqual(m.map((t) => t.role), ["user", "assistant", "user", "assistant"]);
});

test("message-history: participant_joined/left appear as inline [system] annotations", () => {
  const m = buildMessageHistory([
    joined(0, "alice"),
    human(1, "alice", "hi"),
    joined(2, "bob"),
    left(3, "bob"),
  ]);
  assert.equal(m.length, 1);
  assert.ok(m[0].content.includes("alice joined"));
  assert.ok(m[0].content.includes("bob joined"));
  assert.ok(m[0].content.includes("bob left"));
});

test("message-history: cancelled with partial appears as assistant turn marked cancelled", () => {
  const m = buildMessageHistory([
    human(0, "alice", "q"),
    cancelled(1, "I was thinking"),
  ]);
  assert.equal(m.length, 2);
  assert.equal(m[1].role, "assistant");
  assert.ok(m[1].content.includes("I was thinking"));
  assert.ok(m[1].content.includes("cancelled"));
});

test("message-history: cancelled with no partial omits the assistant turn", () => {
  const m = buildMessageHistory([
    human(0, "alice", "q"),
    cancelled(1, undefined),
  ]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
});

test("message-history: session_created/agent_task_queued/started/failed don't pollute the API context", () => {
  const m = buildMessageHistory([
    { type: "session_created", seq: 0, ts: 0, session_id: "s", workspace: "/w", artifact: "/a" },
    { type: "agent_task_queued", seq: 1, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
    { type: "agent_task_started", seq: 2, ts: 0, task_id: "t1" },
    { type: "agent_task_failed", seq: 3, ts: 0, task_id: "t1", error: "boom" },
    human(4, "alice", "hi"),
  ]);
  assert.equal(m.length, 1);
  assert.ok(m[0].content.includes("[alice] hi"));
  assert.ok(!m[0].content.includes("session_created"));
  assert.ok(!m[0].content.includes("task_id"));
});

test("message-history: empty events produces a placeholder user turn (Anthropic API needs user-first)", () => {
  const m = buildMessageHistory([]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
});
