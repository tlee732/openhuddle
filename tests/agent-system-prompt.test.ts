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

test("system-prompt (M3): describes tool workflow without enumerating per-tool descriptions", () => {
  // The SDK's tool schemas carry the per-tool documentation (parameters,
  // semantics). The system prompt focuses on the workflow — when to read,
  // when to Write vs Edit, narrating actions to humans, etc. We don't want
  // the prompt repeating per-tool schema text, which would drift from the
  // SDK definitions.
  const p = buildSystemPrompt({ workspace: "/w", artifact: "/a/prd.md" });
  // Workflow guidance must be present.
  assert.ok(/Read|Glob|Grep/.test(p), "must mention the read tools");
  assert.ok(/Write|Edit/.test(p), "must mention the write tools");
  assert.ok(/before/.test(p), "must convey 'read before propose'");
  // Prompt should not be a re-statement of the SDK schemas.
  assert.ok(!p.includes("input_schema"), "should not repeat SDK schema text");
  assert.ok(!p.includes("required"), "should not repeat SDK schema text");
});

test("system-prompt (M3): names the boundaries (workspace + artifact-only writes)", () => {
  const p = buildSystemPrompt({ workspace: "/w", artifact: "/a/prd.md" });
  // The boundary statements must be explicit. Without these, Claude may
  // probe and the user sees a stream of denials in the transcript.
  assert.ok(/scoped to the workspace|outside the workspace/.test(p), "must mention workspace scope");
  assert.ok(/only.*artifact|artifact.*only/i.test(p), "must mention artifact-only writes");
  assert.ok(/denied/.test(p), "must say what happens when boundaries are crossed");
});
