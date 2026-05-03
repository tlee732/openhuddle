import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "../src/agent/system-prompt.ts";

test("system-prompt: includes workspace + artifact paths", () => {
  const p = buildSystemPrompt({ workspace: "/path/to/work", artifact: "/path/to/work/prd.md" });
  assert.ok(p.includes("/path/to/work"));
  assert.ok(p.includes("/path/to/work/prd.md"));
});

test("system-prompt: states only-respond-on-@claude rule", () => {
  const p = buildSystemPrompt({ workspace: "/w", artifact: "/a" });
  assert.ok(p.includes("@claude"), "must mention @claude trigger");
  assert.ok(p.includes("/ask"), "must mention /ask trigger");
  assert.ok(/only|ONLY/.test(p), "must convey 'only' respond when invoked");
});

test("system-prompt: explains nickname tagging convention", () => {
  const p = buildSystemPrompt({ workspace: "/w", artifact: "/a" });
  assert.ok(p.includes("[<nickname>]") || p.includes("[nickname]"), "must explain prefix convention");
});
