// Pure helpers used by MessageItem to format tool calls and tool results
// in the transcript. Compact unit tests; the React rendering layer is
// covered separately in tests/web-message-item.test.tsx.

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatToolUse, previewToolResult } from "../web/src/lib/toolDisplay.ts";
import type { ContentBlockToolUse } from "../src/protocol/events.ts";

function tu(name: string, input: Record<string, unknown>): ContentBlockToolUse {
  return { type: "tool_use", id: "tu1", name, input };
}

test("toolDisplay: Read shows basename of path, not full path", () => {
  const d = formatToolUse(tu("Read", { path: "/Users/x/work/feature.md" }));
  assert.deepStrictEqual(d, { tool: "Read", arg: "feature.md" });
});

test("toolDisplay: Edit shows basename", () => {
  const d = formatToolUse(tu("Edit", { file_path: "/w/prd.md", old_string: "x", new_string: "y" }));
  assert.deepStrictEqual(d, { tool: "Edit", arg: "prd.md" });
});

test("toolDisplay: Glob shows the pattern verbatim", () => {
  const d = formatToolUse(tu("Glob", { pattern: "**/*.ts", path: "/w" }));
  assert.deepStrictEqual(d, { tool: "Glob", arg: "**/*.ts" });
});

test("toolDisplay: Grep shows the pattern verbatim", () => {
  const d = formatToolUse(tu("Grep", { pattern: "auth" }));
  assert.deepStrictEqual(d, { tool: "Grep", arg: "auth" });
});

test("toolDisplay: unknown tool name passes through with empty arg", () => {
  const d = formatToolUse(tu("DropTable", { table: "users" }));
  assert.deepStrictEqual(d, { tool: "DropTable", arg: "" });
});

test("toolDisplay: missing string field falls back to empty (no crash)", () => {
  const d = formatToolUse(tu("Read", { /* no path */ }));
  assert.deepStrictEqual(d, { tool: "Read", arg: "" });
});

test("toolDisplay: Windows-style path separators handled", () => {
  const d = formatToolUse(tu("Read", { path: "C:\\Users\\x\\work\\feature.md" }));
  assert.equal(d.arg, "feature.md");
});

// === previewToolResult ===

test("previewToolResult: empty content returns 0 lines, no expand", () => {
  const p = previewToolResult("");
  assert.deepStrictEqual(p, { preview: "", totalLines: 0, hasMore: false });
});

test("previewToolResult: short content (≤2 lines) returns no hasMore", () => {
  const p = previewToolResult("one line only");
  assert.equal(p.totalLines, 1);
  assert.equal(p.hasMore, false);
  assert.equal(p.preview, "one line only");
});

test("previewToolResult: exactly 2 lines returns no hasMore", () => {
  const p = previewToolResult("a\nb");
  assert.equal(p.totalLines, 2);
  assert.equal(p.hasMore, false);
  assert.equal(p.preview, "a\nb");
});

test("previewToolResult: 3+ lines returns hasMore=true with first 2 in preview", () => {
  const p = previewToolResult("a\nb\nc\nd");
  assert.equal(p.totalLines, 4);
  assert.equal(p.hasMore, true);
  assert.equal(p.preview, "a\nb");
});

test("previewToolResult: respects custom previewLines parameter", () => {
  const p = previewToolResult("a\nb\nc\nd", 1);
  assert.equal(p.preview, "a");
  assert.equal(p.hasMore, true);
});
