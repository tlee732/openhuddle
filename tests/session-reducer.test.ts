// Pure unit tests for the client session reducer. Lives in tests/ so it runs
// alongside the server tests via `npm test` (node --test). No DOM / React dep.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialSessionState,
  sessionReducer,
  type SessionState,
} from "../web/src/hooks/sessionReducer.ts";

function joined(state: SessionState, current_participants: { connection_id: string; nickname: string }[], myId = "me"): SessionState {
  return sessionReducer(state, {
    type: "event",
    event: { type: "joined", connection_id: myId, current_participants },
  });
}

function participantJoined(state: SessionState, connection_id: string, nickname: string, seq = 0, ts = 0): SessionState {
  return sessionReducer(state, {
    type: "event",
    event: { type: "participant_joined", connection_id, nickname, seq, ts },
  });
}

function participantLeft(state: SessionState, connection_id: string, nickname: string, seq = 0, ts = 0): SessionState {
  return sessionReducer(state, {
    type: "event",
    event: { type: "participant_left", connection_id, nickname, seq, ts },
  });
}

function typing(state: SessionState, connection_id: string, nickname: string, started: boolean): SessionState {
  return sessionReducer(state, {
    type: "event",
    event: { type: "typing", connection_id, nickname, started, ts: 0 },
  });
}

test("session-reducer regression: participant_joined dedupes when already in snapshot (the double-count bug)", () => {
  // Reproduces the bug user reported: snapshot seeds the joiner + everyone online,
  // then the server replays participant_joined for the same users → double count.
  let state = initialSessionState;
  // Server's `joined` event includes the joiner themselves + Tim - product (already online).
  state = joined(state, [
    { connection_id: "c1", nickname: "Tim - product" },
    { connection_id: "c2", nickname: "Tim - eng" },
  ], "c2");
  // Replay: Tim - product's participant_joined event from history.
  state = participantJoined(state, "c1", "Tim - product", 1, 1);
  // Then the joiner's own participant_joined arrives via broadcast.
  state = participantJoined(state, "c2", "Tim - eng", 2, 2);

  assert.equal(state.participants.length, 2, "participants should not double-count after snapshot + replay overlap");
  assert.deepStrictEqual(
    state.participants.map((p) => p.connection_id).sort(),
    ["c1", "c2"],
  );
});

test("session-reducer: participant_joined adds new participant", () => {
  let state = initialSessionState;
  state = participantJoined(state, "c1", "Alice", 0, 0);
  assert.equal(state.participants.length, 1);
  assert.equal(state.participants[0].nickname, "Alice");
  assert.equal(state.lastSeq, 0);
});

test("session-reducer: participant_left removes participant + clears their typing entry", () => {
  let state = initialSessionState;
  state = participantJoined(state, "c1", "Alice", 0, 0);
  state = participantJoined(state, "c2", "Bob", 1, 0);
  state = typing(state, "c1", "Alice", true);
  state = { ...state, myConnectionId: "c2" }; // typing exclusion expects myConnectionId
  state = typing(state, "c1", "Alice", true);
  assert.equal(state.participants.length, 2);
  assert.ok("c1" in state.typingByConnId);

  state = participantLeft(state, "c1", "Alice", 2, 0);
  assert.equal(state.participants.length, 1);
  assert.equal(state.participants[0].connection_id, "c2");
  assert.ok(!("c1" in state.typingByConnId), "typing entry must be cleared on leave");
});

test("session-reducer: participant_left for unknown connection is a no-op (idempotent)", () => {
  let state = initialSessionState;
  state = participantJoined(state, "c1", "Alice", 0, 0);
  const before = state.participants;
  state = participantLeft(state, "c2", "Bob", 1, 0); // Bob never joined
  assert.deepStrictEqual(state.participants, before, "filtering an absent connection should be a no-op");
});

test("session-reducer: typing event for self is ignored", () => {
  let state: SessionState = { ...initialSessionState, myConnectionId: "me" };
  state = typing(state, "me", "Alice", true);
  assert.deepStrictEqual(state.typingByConnId, {}, "self-typing should not appear in the indicator");
});

test("session-reducer: typing started/stopped toggles the entry", () => {
  let state: SessionState = { ...initialSessionState, myConnectionId: "other" };
  state = typing(state, "c1", "Alice", true);
  assert.equal(state.typingByConnId["c1"], "Alice");
  state = typing(state, "c1", "Alice", false);
  assert.ok(!("c1" in state.typingByConnId));
});

test("session-reducer: error before join routes to joinError", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "error", reason: "nickname_taken" },
  });
  assert.equal(state.joinError, "nickname_taken");
  assert.equal(state.composerError, null);
});

test("session-reducer: error after join routes composer-class reasons to composerError", () => {
  let state = { ...initialSessionState, joined: true };
  state = sessionReducer(state, {
    type: "event",
    event: { type: "error", reason: "empty_message" },
  });
  assert.equal(state.composerError, "empty_message");
  assert.equal(state.joinError, null);
});

test("session-reducer: error after join with non-composer reason is dropped (avoid corrupting state)", () => {
  let state = { ...initialSessionState, joined: true };
  const before = state;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "error", reason: "internal_error" },
  });
  assert.deepStrictEqual(state, before);
});

test("session-reducer: replay_complete sets the flag without otherwise mutating state", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "replay_complete", head_seq: 5 },
  });
  assert.equal(state.replayComplete, true);
});

test("session-reducer: human_message events accumulate in events[] with seq tracking", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: {
      type: "human_message",
      seq: 3,
      ts: 100,
      connection_id: "c1",
      nickname: "Alice",
      content: "hi",
    },
  });
  assert.equal(state.events.length, 1);
  assert.equal(state.lastSeq, 3);
});

// === agent event reducer tests ===

test("session-reducer: agent_task_queued tracks the task in agentTasks", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: {
      type: "agent_task_queued",
      seq: 0, ts: 0,
      task_id: "t1", kind: "response",
      triggered_by_seq: -1, triggered_by_nickname: "alice",
    },
  });
  assert.equal(state.agentTasks["t1"].status, "queued");
  assert.equal(state.agentTasks["t1"].triggered_by_nickname, "alice");
  assert.equal(state.agentTasks["t1"].partial, "");
});

test("session-reducer: agent_task_started flips status to running", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_started", seq: 1, ts: 0, task_id: "t1" },
  });
  assert.equal(state.agentTasks["t1"].status, "running");
});

test("session-reducer: agent_chunk accumulates partial content for the running task", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, { type: "event", event: { type: "agent_chunk", ts: 0, task_id: "t1", delta: "Hello" } });
  state = sessionReducer(state, { type: "event", event: { type: "agent_chunk", ts: 0, task_id: "t1", delta: " world" } });
  assert.equal(state.agentTasks["t1"].partial, "Hello world");
});

test("session-reducer: agent_chunk for unknown task_id is a no-op", () => {
  let state = initialSessionState;
  const before = state;
  state = sessionReducer(state, { type: "event", event: { type: "agent_chunk", ts: 0, task_id: "unknown", delta: "x" } });
  assert.deepStrictEqual(state, before);
});

test("session-reducer: agent_message_complete drops the in-progress task and appends to events", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_message_complete", seq: 1, ts: 0, task_id: "t1", content: "Final response" },
  });
  assert.ok(!("t1" in state.agentTasks), "completed task must drop from in-progress map");
  const last = state.events[state.events.length - 1];
  assert.equal((last as { type: string }).type, "agent_message_complete");
});

test("session-reducer: agent_task_failed drops the task and appends to events", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_failed", seq: 1, ts: 0, task_id: "t1", error: "api error" },
  });
  assert.ok(!("t1" in state.agentTasks));
});

test("session-reducer: agent_task_cancelled drops the task and appends to events", () => {
  let state = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, { type: "event", event: { type: "agent_chunk", ts: 0, task_id: "t1", delta: "partial" } });
  state = sessionReducer(state, {
    type: "event",
    event: {
      type: "agent_task_cancelled",
      seq: 1, ts: 0, task_id: "t1",
      cancelled_by_nickname: "bob",
      partial_content: "partial",
    },
  });
  assert.ok(!("t1" in state.agentTasks));
});

test("session-reducer: agent_rate_limited error after join routes to agentError", () => {
  let state = { ...initialSessionState, joined: true };
  state = sessionReducer(state, { type: "event", event: { type: "error", reason: "agent_rate_limited" } });
  assert.equal(state.agentError, "agent_rate_limited");
  assert.equal(state.composerError, null);
});

test("session-reducer (M3): agent_message_complete WITH tool_use keeps the task alive and resets partial", () => {
  // Multi-round task: round 1 streams text + a tool_use block. Until the
  // terminal round arrives, the task must stay in agentTasks so the next
  // round's chunks have something to attach to. The streaming `partial`
  // buffer resets so round 2's deltas don't append to round 1's text.
  let state: SessionState = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_started", seq: 1, ts: 0, task_id: "t1" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_chunk", ts: 0, task_id: "t1", delta: "Reading. " },
  });
  assert.equal(state.agentTasks["t1"]?.partial, "Reading. ");
  state = sessionReducer(state, {
    type: "event",
    event: {
      type: "agent_message_complete",
      seq: 2,
      ts: 0,
      task_id: "t1",
      content: "Reading. ",
      content_blocks: [
        { type: "text", text: "Reading. " },
        { type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } },
      ],
    },
  });
  // Task still present (more rounds coming after tool_result), partial reset.
  assert.ok("t1" in state.agentTasks, "task must stay alive while tool_use is pending");
  assert.equal(state.agentTasks["t1"].partial, "", "partial must reset between rounds");
});

test("session-reducer (M3): agent_message_complete WITHOUT tool_use is terminal and drops the task", () => {
  let state: SessionState = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: {
      type: "agent_message_complete",
      seq: 1,
      ts: 0,
      task_id: "t1",
      content: "Done.",
      content_blocks: [{ type: "text", text: "Done." }],
    },
  });
  assert.ok(!("t1" in state.agentTasks), "task must be dropped when content_blocks has no tool_use");
});

test("session-reducer (M3.5c): artifact_updated populates artifactUpdatedAt and artifactSeq from the event", () => {
  let state: SessionState = initialSessionState;
  assert.equal(state.artifactUpdatedAt, null);
  assert.equal(state.artifactSeq, null);
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 5, ts: 1700_000_000_000, content: "hello" },
  });
  assert.equal(state.artifactUpdatedAt, 1700_000_000_000);
  assert.equal(state.artifactSeq, 5);
  // A second update advances both fields.
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 7, ts: 1700_000_120_000, content: "later" },
  });
  assert.equal(state.artifactUpdatedAt, 1700_000_120_000);
  assert.equal(state.artifactSeq, 7);
});

test("session-reducer (M3 D): artifact_updated populates artifactContent and is replay-idempotent", () => {
  // First Edit: artifactContent goes from null to the new content.
  let state: SessionState = initialSessionState;
  assert.equal(state.artifactContent, null);
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 0, ts: 0, content: "# Draft\n\nfirst pass" },
  });
  assert.equal(state.artifactContent, "# Draft\n\nfirst pass");

  // Second Edit: replaces.
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 1, ts: 0, content: "# Draft\n\nrevised" },
  });
  assert.equal(state.artifactContent, "# Draft\n\nrevised");

  // Replaying the same event sequence on a fresh state yields the same final
  // content. This is what makes Phase D correct without a snapshot mechanism:
  // a fresh joiner who replays all artifact_updated events ends up with the
  // same artifactContent as the host.
  let replay: SessionState = initialSessionState;
  for (const ev of state.events) {
    replay = sessionReducer(replay, { type: "event", event: ev });
  }
  assert.equal(replay.artifactContent, state.artifactContent);
});

test("session-reducer (M3.5e): artifact_updated captures previous content before replacing (for diff)", () => {
  // First update: previous starts null because there was no prior content.
  let state: SessionState = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 0, ts: 0, content: "first" },
  });
  assert.equal(state.artifactContent, "first");
  assert.equal(state.previousArtifactContent, null, "no previous on the very first update");

  // Second update: previous = first, current = second.
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 1, ts: 0, content: "second" },
  });
  assert.equal(state.artifactContent, "second");
  assert.equal(state.previousArtifactContent, "first");

  // Third: previous shifts to second.
  state = sessionReducer(state, {
    type: "event",
    event: { type: "artifact_updated", seq: 2, ts: 0, content: "third" },
  });
  assert.equal(state.artifactContent, "third");
  assert.equal(state.previousArtifactContent, "second");
});

test("session-reducer (M3 D): events list still grows on artifact_updated, in order, with the right contents (replay correctness)", () => {
  let state: SessionState = initialSessionState;
  const e0 = { type: "artifact_updated" as const, seq: 0, ts: 100, content: "x" };
  const e1 = { type: "artifact_updated" as const, seq: 1, ts: 200, content: "y" };
  state = sessionReducer(state, { type: "event", event: e0 });
  state = sessionReducer(state, { type: "event", event: e1 });
  assert.equal(state.events.length, 2);
  assert.deepStrictEqual(state.events[0], e0);
  assert.deepStrictEqual(state.events[1], e1);
  assert.equal(state.lastSeq, 1);
});

test("session-reducer (M3): legacy agent_message_complete (no content_blocks) is terminal", () => {
  // Pre-M3 agent_message_complete events have no content_blocks. Treat them as
  // terminal (the old behavior) so old logs replay correctly.
  let state: SessionState = initialSessionState;
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_task_queued", seq: 0, ts: 0, task_id: "t1", kind: "response", triggered_by_seq: 0, triggered_by_nickname: "alice" },
  });
  state = sessionReducer(state, {
    type: "event",
    event: { type: "agent_message_complete", seq: 1, ts: 0, task_id: "t1", content: "ok" },
  });
  assert.ok(!("t1" in state.agentTasks));
});
