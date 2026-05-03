import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessageHistory } from "../src/agent/messageHistory.ts";
import {
  CANCELLED_TOOL_RESULT_SENTINEL,
  flattenAssistantText,
} from "../src/agent/contentBlocks.ts";
import type { ContentBlock, PersistentEvent } from "../src/protocol/events.ts";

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

// Type-narrowing helper for the existing chat-only tests, where every turn
// content is expected to be the legacy `string` form. Using a single helper
// makes the narrowing intent explicit and keeps the tests readable.
function asString(content: string | ContentBlock[]): string {
  assert.equal(typeof content, "string", "expected string content (chat-only path)");
  return content as string;
}

function asBlocks(content: string | ContentBlock[]): ContentBlock[] {
  assert.ok(Array.isArray(content), "expected ContentBlock[] content (tool-use path)");
  return content as ContentBlock[];
}

test("message-history: human messages get [nickname] prefix", () => {
  const m = buildMessageHistory([human(0, "alice", "hi")]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
  assert.ok(asString(m[0].content).includes("[alice] hi"));
});

test("message-history: consecutive human messages merged into one user turn", () => {
  const m = buildMessageHistory([
    human(0, "alice", "what about oauth?"),
    human(1, "bob", "i prefer cookies"),
  ]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
  const c = asString(m[0].content);
  assert.ok(c.includes("[alice]"));
  assert.ok(c.includes("[bob]"));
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
  const c = asString(m[0].content);
  assert.ok(c.includes("alice joined"));
  assert.ok(c.includes("bob joined"));
  assert.ok(c.includes("bob left"));
});

test("message-history: cancelled with partial appears as assistant turn marked cancelled", () => {
  const m = buildMessageHistory([
    human(0, "alice", "q"),
    cancelled(1, "I was thinking"),
  ]);
  assert.equal(m.length, 2);
  assert.equal(m[1].role, "assistant");
  const c = asString(m[1].content);
  assert.ok(c.includes("I was thinking"));
  assert.ok(c.includes("cancelled"));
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
  const c = asString(m[0].content);
  assert.ok(c.includes("[alice] hi"));
  assert.ok(!c.includes("session_created"));
  assert.ok(!c.includes("task_id"));
});

test("message-history: empty events produces a placeholder user turn (Anthropic API needs user-first)", () => {
  const m = buildMessageHistory([]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
});

// === tool-use round-tripping (M3) ===

function agentWithBlocks(seq: number, blocks: ContentBlock[]): PersistentEvent {
  return {
    type: "agent_message_complete",
    seq,
    ts: 0,
    task_id: "t1",
    content: flattenAssistantText(blocks),
    content_blocks: blocks,
  };
}

function toolResult(
  seq: number,
  id: string,
  content: string,
  is_error = false,
): PersistentEvent {
  return {
    type: "agent_tool_result",
    seq,
    ts: 0,
    task_id: "t1",
    tool_use_id: id,
    tool_name: "Read",
    is_error,
    content,
  };
}

test("message-history: assistant turn carries content_blocks in original order", () => {
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [
      { type: "text", text: "Reading the file." },
      { type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } },
    ]),
    toolResult(2, "tu1", "// foo.ts contents"),
    agentWithBlocks(3, [{ type: "text", text: "Done." }]),
  ]);
  assert.equal(m.length, 4);
  assert.equal(m[1].role, "assistant");
  const blocks = asBlocks(m[1].content);
  assert.equal(blocks.length, 2);
  assert.deepStrictEqual(blocks[0], { type: "text", text: "Reading the file." });
  assert.deepStrictEqual(blocks[1], { type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } });
});

test("message-history: tool_result lands in the user turn after the tool_use, with full content preserved", () => {
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [{ type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } }]),
    toolResult(2, "tu1", "// foo.ts contents"),
    agentWithBlocks(3, [{ type: "text", text: "Done." }]),
  ]);
  assert.equal(m[2].role, "user");
  const blocks = asBlocks(m[2].content);
  assert.equal(blocks.length, 1);
  assert.deepStrictEqual(blocks[0], {
    type: "tool_result",
    tool_use_id: "tu1",
    content: "// foo.ts contents",
  });
});

test("message-history: tool_results precede human text in the same user turn", () => {
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [{ type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } }]),
    toolResult(2, "tu1", "// foo.ts contents"),
    human(3, "alice", "now what?"),
    agentWithBlocks(4, [{ type: "text", text: "Done." }]),
  ]);
  const userAfterTool = m[2];
  assert.equal(userAfterTool.role, "user");
  const blocks = asBlocks(userAfterTool.content);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "tool_result");
  assert.equal(blocks[1].type, "text");
  assert.equal((blocks[0] as { tool_use_id: string }).tool_use_id, "tu1");
  assert.equal((blocks[1] as { text: string }).text, "[alice] now what?");
});

test("message-history: dangling tool_use without tool_result gets synthesized is_error result with sentinel content", () => {
  // Models a task cancelled mid-call: assistant turn issued tool_use but no
  // tool_result event was logged before cancellation. The next user-turn flush
  // must invent an is_error tool_result so the API doesn't reject the history,
  // and the sentinel content must clearly say cancelled (not empty success).
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [{ type: "tool_use", id: "tu_orphan", name: "Read", input: { path: "/w/foo.ts" } }]),
    human(2, "alice", "actually nevermind"),
    agentWithBlocks(3, [{ type: "text", text: "OK." }]),
  ]);
  const userAfterTool = m[2];
  const blocks = asBlocks(userAfterTool.content);
  assert.equal(blocks.length, 2, "synthesized tool_result + alice's text");
  assert.deepStrictEqual(blocks[0], {
    type: "tool_result",
    tool_use_id: "tu_orphan",
    content: CANCELLED_TOOL_RESULT_SENTINEL,
    is_error: true,
  });
  assert.equal((blocks[1] as { type: "text"; text: string }).text, "[alice] actually nevermind");
});

test("message-history: dangling tool_use at end of events still gets synthesized in a final user turn", () => {
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [{ type: "tool_use", id: "tu_end", name: "Read", input: { path: "/w/foo.ts" } }]),
  ]);
  // user, assistant, user(synthesized) — three turns, ending with a user turn
  // that carries the synthesized tool_result. Without this final flush, the
  // assistant turn would dangle and the next API call would 400.
  assert.equal(m.length, 3);
  assert.equal(m[2].role, "user");
  const blocks = asBlocks(m[2].content);
  assert.equal(blocks.length, 1);
  assert.deepStrictEqual(blocks[0], {
    type: "tool_result",
    tool_use_id: "tu_end",
    content: CANCELLED_TOOL_RESULT_SENTINEL,
    is_error: true,
  });
});

test("message-history: N tool_use blocks with mixed results — missing ones synthesized, real ones preserved", () => {
  // Combinatorial check: assistant emits three tool_use blocks (a,b,c) but only
  // b's result actually arrives. The reducer must emit three tool_results in
  // the next user turn — two synthesized is_error, one real — keyed by id.
  const m = buildMessageHistory([
    human(0, "alice", "do three things"),
    agentWithBlocks(1, [
      { type: "tool_use", id: "a", name: "Read", input: { path: "/w/a.ts" } },
      { type: "tool_use", id: "b", name: "Read", input: { path: "/w/b.ts" } },
      { type: "tool_use", id: "c", name: "Read", input: { path: "/w/c.ts" } },
    ]),
    toolResult(2, "b", "// b contents"),
    human(3, "alice", "next"),
    agentWithBlocks(4, [{ type: "text", text: "OK." }]),
  ]);
  const userAfterTools = m[2];
  const blocks = asBlocks(userAfterTools.content);
  // 3 tool_results + 1 text from alice
  assert.equal(blocks.length, 4);
  const byId = new Map<string, ContentBlock>();
  for (const b of blocks) {
    if (b.type === "tool_result") byId.set(b.tool_use_id, b);
  }
  assert.equal(byId.size, 3);
  assert.equal((byId.get("a") as { is_error?: boolean }).is_error, true);
  assert.equal((byId.get("b") as { content: string; is_error?: boolean }).content, "// b contents");
  assert.equal((byId.get("b") as { is_error?: boolean }).is_error, undefined);
  assert.equal((byId.get("c") as { is_error?: boolean }).is_error, true);
});

test("message-history: cancellation event after a tool_use turn synthesizes the dangling result", () => {
  // M3 cancellation contract: agent_message_complete with tool_use, then
  // agent_task_cancelled with no partial_content. The cancellation handler
  // does nothing on its own; the trailing flushUser is what picks up the
  // dangling pendingToolUseIds and emits the synthesized result.
  const m = buildMessageHistory([
    human(0, "alice", "read foo"),
    agentWithBlocks(1, [{ type: "tool_use", id: "tu_late", name: "Read", input: { path: "/w/foo.ts" } }]),
    cancelled(2, undefined),
  ]);
  // Should be exactly: user, assistant(tool_use), user(synthesized result).
  // No spurious assistant turn from the cancellation event itself.
  assert.equal(m.length, 3);
  assert.equal(m[2].role, "user");
  const blocks = asBlocks(m[2].content);
  assert.equal(blocks.length, 1);
  assert.deepStrictEqual(blocks[0], {
    type: "tool_result",
    tool_use_id: "tu_late",
    content: CANCELLED_TOOL_RESULT_SENTINEL,
    is_error: true,
  });
});

test("message-history: orphan tool_result (no matching tool_use) is appended verbatim — documents loose accept behavior", () => {
  // Regression test: the reducer accepts any agent_tool_result even without a
  // matching pending tool_use_id. The Anthropic API would reject this on the
  // next call (orphan tool_result), but at the reducer layer we accept and
  // forward — the failure surfaces at the API boundary. If we tighten this
  // (validate or warn), update or remove this test.
  const m = buildMessageHistory([
    human(0, "alice", "q"),
    toolResult(1, "tu_nowhere", "leftover"),
    agent(2, "ok"),
  ]);
  // user(text + orphan tool_result), assistant
  assert.equal(m.length, 2);
  assert.equal(m[0].role, "user");
  const blocks = asBlocks(m[0].content);
  assert.ok(blocks.some((b) => b.type === "tool_result" && b.tool_use_id === "tu_nowhere"));
});

test("message-history: agent_message_complete without content_blocks falls back to string content (legacy logs)", () => {
  // Pre-M3 event_log entries don't carry content_blocks; the reducer must keep
  // working on them.
  const m = buildMessageHistory([human(0, "alice", "q"), agent(1, "a")]);
  assert.equal(m[1].role, "assistant");
  assert.equal(asString(m[1].content), "a");
});

test("message-history: artifact_updated events are skipped (state, not conversation)", () => {
  const m = buildMessageHistory([
    human(0, "alice", "draft the prd"),
    { type: "artifact_updated", seq: 1, ts: 0, content: "# PRD\n\nDraft." },
    agentWithBlocks(2, [{ type: "text", text: "Done drafting." }]),
  ]);
  assert.equal(m.length, 2);
  assert.equal(m[0].role, "user");
  assert.equal(m[1].role, "assistant");
  // The artifact body must not leak into the user turn — those bytes live in
  // session state, not in the API context.
  assert.ok(!asString(m[0].content).includes("# PRD"));
});
