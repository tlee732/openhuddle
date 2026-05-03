// Pure unit tests for the auto-scroll helper that decides which events count
// as "visible in the transcript." Without this gate, MessageList scrolls on
// every artifact_updated — which fires N times per Claude turn, yanking the
// page down even when nothing in the transcript changed.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countRenderableInTranscript,
  isRenderableInTranscript,
} from "../web/src/lib/renderableEvents.ts";
import type { PersistentEvent } from "../src/protocol/events.ts";

function human(seq: number): PersistentEvent {
  return { type: "human_message", seq, ts: 0, connection_id: "c1", nickname: "alice", content: "hi" };
}

function artifactUpdated(seq: number): PersistentEvent {
  return { type: "artifact_updated", seq, ts: 0, content: "stuff" };
}

function toolResult(seq: number): PersistentEvent {
  return {
    type: "agent_tool_result", seq, ts: 0,
    task_id: "t1", tool_use_id: "tu1", tool_name: "Read", is_error: false, content: "x",
  };
}

test("renderable-events: artifact_updated is excluded", () => {
  assert.equal(isRenderableInTranscript(artifactUpdated(0)), false);
});

test("renderable-events: human_message is included", () => {
  assert.equal(isRenderableInTranscript(human(0)), true);
});

test("renderable-events: agent_tool_result is currently included (M3.5b will render it)", () => {
  // Pinning current behavior: tool results count toward the renderable set.
  // M3.5b adds explicit rendering in MessageItem; if a future change reverts
  // this, the auto-scroll will silently stop firing on tool results.
  assert.equal(isRenderableInTranscript(toolResult(0)), true);
});

test("renderable-events: count excludes only artifact_updated, by identity", () => {
  // Asserts exact set, not just the count, so a bug that excluded the wrong
  // event type (e.g., human_message instead of artifact_updated) would still
  // produce count=3 but a wrong identity check.
  const events: PersistentEvent[] = [
    human(0),
    artifactUpdated(1),
    toolResult(2),
    artifactUpdated(3),
    human(4),
  ];
  const keptSeqs = events.filter(isRenderableInTranscript).map((e) => e.seq);
  assert.deepStrictEqual(keptSeqs, [0, 2, 4]);
  assert.equal(countRenderableInTranscript(events), 3);
});

test("renderable-events: empty array returns 0 (regression guard for off-by-one)", () => {
  assert.equal(countRenderableInTranscript([]), 0);
});
