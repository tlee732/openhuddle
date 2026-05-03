// Renders MessageItem with renderToStaticMarkup and asserts on the resulting
// HTML. No React Testing Library dep — node:test + react-dom/server is enough
// for shape-level assertions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { MessageItem } from "../web/src/components/MessageItem.tsx";
import type { ContentBlock, PersistentEvent } from "../src/protocol/events.ts";

function render(event: PersistentEvent): string {
  return renderToStaticMarkup(<MessageItem event={event} />);
}

function agentComplete(content: string, content_blocks?: ContentBlock[]): PersistentEvent {
  return {
    type: "agent_message_complete",
    seq: 0,
    ts: 0,
    task_id: "t1",
    content,
    ...(content_blocks ? { content_blocks } : {}),
  };
}

function toolResult(
  content: string,
  opts: { is_error?: boolean; tool_name?: string } = {},
): PersistentEvent {
  return {
    type: "agent_tool_result",
    seq: 0,
    ts: 0,
    task_id: "t1",
    tool_use_id: "tu1",
    tool_name: opts.tool_name ?? "Read",
    is_error: opts.is_error ?? false,
    content,
  };
}

// === agent_message_complete: content_blocks rendering ===

test("MessageItem: legacy agent_message_complete (no content_blocks) renders the flat content text", () => {
  const html = render(agentComplete("Hello world"));
  assert.ok(html.includes("Hello world"));
  // No tool-use chips when there are no blocks.
  assert.ok(!html.includes("tool-use-chip"));
});

test("MessageItem: agent_message_complete with text + tool_use blocks renders both inline and in order", () => {
  // Fixture text intentionally avoids "Read" so html.includes("Read") below
  // can only be satisfied by the chip's tool-name span — guards against the
  // class of bug where a missing chip body still passes substring matches.
  const html = render(agentComplete("Let me check that file.", [
    { type: "text", text: "Let me check that file." },
    { type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/foo.ts" } },
  ]));
  // Text content present.
  assert.ok(html.includes("Let me check that file."));
  // Chip body present — assert on the precise span, not just substring "Read"
  // (which would also match e.g. "Reading...").
  assert.ok(/<span class="tool-name">Read<\/span>/.test(html), "chip must render Read in tool-name span");
  assert.ok(html.includes("foo.ts"));
  // Order: text comes before the chip in the DOM.
  const textIdx = html.indexOf("Let me check that file.");
  const chipIdx = html.indexOf("tool-use-chip");
  assert.ok(textIdx < chipIdx, "text block must precede tool_use chip");
});

test("MessageItem: agent_message_complete with multiple tool_use blocks renders one chip per call", () => {
  const html = render(agentComplete("", [
    { type: "tool_use", id: "tu1", name: "Read", input: { path: "/w/a.ts" } },
    { type: "tool_use", id: "tu2", name: "Edit", input: { file_path: "/w/prd.md" } },
  ]));
  // Two chips rendered.
  const chipMatches = html.match(/class="tool-use-chip"/g) ?? [];
  assert.equal(chipMatches.length, 2);
  assert.ok(html.includes("Read"));
  assert.ok(html.includes("Edit"));
  assert.ok(html.includes("a.ts"));
  assert.ok(html.includes("prd.md"));
});

test("MessageItem: tool_use chip carries the tool_use_id in title for diagnostics", () => {
  const html = render(agentComplete("", [
    { type: "tool_use", id: "tu-debug-handle", name: "Read", input: { path: "/w/x.ts" } },
  ]));
  assert.ok(html.includes("tool_use_id: tu-debug-handle"));
});

// === agent_tool_result: preview / expand ===

test("MessageItem: short tool_result (≤2 lines) renders inline, no <details>", () => {
  const html = render(toolResult("// short", { tool_name: "Read" }));
  assert.ok(!html.includes("<details"));
  assert.ok(html.includes("// short"));
  assert.ok(html.includes("Read"));
});

test("MessageItem: long tool_result (>2 lines) renders inside <details> with preview + line count", () => {
  const html = render(toolResult("a\nb\nc\nd\ne", { tool_name: "Read" }));
  assert.ok(html.includes("<details"));
  // First two lines surface in the summary.
  assert.ok(html.includes("a\nb"), "preview must contain first 2 lines");
  // The `5 lines` count appears.
  assert.ok(/5 lines/.test(html), "must show total line count");
  // Full body is in the details (renderToStaticMarkup includes both summary and body).
  assert.ok(html.includes("a\nb\nc\nd\ne"));
});

test("MessageItem: is_error tool_result picks up the error class", () => {
  const html = render(toolResult("denied: outside workspace", { is_error: true }));
  assert.ok(/class="tool-result error"/.test(html), "must apply error class");
  assert.ok(html.includes("denied: outside workspace"));
});

// === multi-round failure / cancel attaches as continuation ===

test("MessageItem: agent_task_failed renders as a continuation line (not a system bubble)", () => {
  const html = render({
    type: "agent_task_failed",
    seq: 0,
    ts: 0,
    task_id: "t1",
    error: "tool_iteration_limit_exceeded (10)",
  });
  assert.ok(/class="message continuation error"/.test(html), "must use continuation chrome, not system bubble");
  assert.ok(html.includes("failed:"));
  assert.ok(html.includes("tool_iteration_limit_exceeded"));
});

test("MessageItem: agent_task_cancelled with no partial renders as a continuation line", () => {
  const html = render({
    type: "agent_task_cancelled",
    seq: 0,
    ts: 0,
    task_id: "t1",
    cancelled_by_nickname: "alice",
  });
  assert.ok(/class="message continuation cancelled"/.test(html));
  assert.ok(html.includes("cancelled by alice"));
  // No <h2>, no big system divider — just the inline ↳ line.
  assert.ok(!html.includes("— Claude task cancelled"));
});

test("MessageItem: agent_task_cancelled WITH partial still renders the agent bubble (preserves visible work)", () => {
  const html = render({
    type: "agent_task_cancelled",
    seq: 0,
    ts: 0,
    task_id: "t1",
    cancelled_by_nickname: "alice",
    partial_content: "I was thinking",
  });
  // Agent-bubble path is preserved: claude name + partial text + cancelled tag.
  assert.ok(html.includes("claude"));
  assert.ok(html.includes("I was thinking"));
  assert.ok(html.includes("cancelled by alice"));
  // NOT a continuation — the work the user can see should keep its bubble.
  assert.ok(!/class="message continuation/.test(html));
});

test("MessageItem: artifact_updated still renders nothing (handled by ArtifactPanel)", () => {
  const html = render({ type: "artifact_updated", seq: 0, ts: 0, content: "# PRD" });
  assert.equal(html, "");
});
