// Compact, human-readable formatting for tool calls and tool results in the
// transcript. Pure — testable in isolation.

import type { ContentBlockToolUse } from "../types";

export interface ToolDisplay {
  tool: string;
  arg: string;
}

// Show a one-line summary like `Read foo.ts`, `Glob **/*.ts`, `Edit prd.md`.
// File paths show as basename only — the full path lives in the tool_result
// or system prompt; in the transcript we want a fast scan.
export function formatToolUse(block: ContentBlockToolUse): ToolDisplay {
  const input = block.input;
  switch (block.name) {
    case "Read":
      return { tool: "Read", arg: basename(stringField(input, "path")) };
    case "Glob":
      return { tool: "Glob", arg: stringField(input, "pattern") };
    case "Grep":
      return { tool: "Grep", arg: stringField(input, "pattern") };
    case "Edit":
      return { tool: "Edit", arg: basename(stringField(input, "file_path")) };
    case "Write":
      return { tool: "Write", arg: basename(stringField(input, "file_path")) };
    default:
      return { tool: block.name, arg: "" };
  }
}

// Split a tool result string into its first N lines (for the collapsed
// preview) and the total line count. Empty content gets an empty preview and
// 0-line count so the UI shows just the tool name without an expand affordance.
export interface ToolResultPreview {
  preview: string;
  totalLines: number;
  hasMore: boolean;
}

export function previewToolResult(content: string, previewLines = 2): ToolResultPreview {
  if (content.length === 0) {
    return { preview: "", totalLines: 0, hasMore: false };
  }
  const lines = content.split("\n");
  const totalLines = lines.length;
  const preview = lines.slice(0, previewLines).join("\n");
  return { preview, totalLines, hasMore: totalLines > previewLines };
}

function stringField(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  return typeof v === "string" ? v : "";
}

function basename(p: string): string {
  if (p.length === 0) return "";
  // Match POSIX and Windows separators. Don't depend on node:path here — this
  // module runs in the browser.
  const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return idx === -1 ? p : p.slice(idx + 1);
}
