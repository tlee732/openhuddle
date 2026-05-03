// Focused tests for the AgentRuntime tool-use loop with a mocked AgentClient
// and ToolExecutor. The queue-level tests exercise the same runtime in
// integration; these verify the loop's branching logic in isolation.

import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, type AgentChunkResult, type AgentClient } from "../src/agent/runtime.ts";
import type { ToolExecutor } from "../src/agent/tools.ts";
import type { ContentBlock } from "../src/protocol/events.ts";

// Build a client that yields a scripted sequence of round responses. Each
// round is a list of chunks. The mock captures every call's input messages so
// tests can assert what was actually sent on the second/third SDK call.
type RoundScript = Array<
  | { delta: string }
  | { text_block_end: true }
  | { tool_use: { id: string; name: string; input: Record<string, unknown> } }
>;

type ScriptedCall = { messages: { role: "user" | "assistant"; content: unknown }[] };
type ScriptedClient = AgentClient & { _calls: ScriptedCall[] };

function makeScriptedClient(rounds: RoundScript[]): ScriptedClient {
  const _calls: ScriptedCall[] = [];
  let call = 0;
  const client: ScriptedClient = {
    _calls,
    async *streamMessage(input) {
      // Snapshot the messages — caller may mutate after the call returns.
      _calls.push({ messages: input.messages.map((m) => ({ role: m.role, content: m.content })) });
      const round = rounds[call++];
      if (!round) {
        throw new Error(`scripted client ran out of rounds at call #${call - 1}`);
      }
      for (const c of round) {
        if (input.abortSignal?.aborted) return;
        if ("delta" in c) yield { delta: c.delta };
        else if ("text_block_end" in c) yield { text_block_end: true };
        else if ("tool_use" in c) yield { tool_use: c.tool_use };
      }
    },
  };
  return client;
}

async function collect(stream: AsyncIterable<AgentChunkResult>): Promise<AgentChunkResult[]> {
  const out: AgentChunkResult[] = [];
  for await (const c of stream) out.push(c);
  return out;
}

const SYSTEM = "you are claude";
const USER_MSG = [{ role: "user" as const, content: "[alice] hi" }];

test("runtime: text-only response yields delta, round_complete, complete (no tool calls)", async () => {
  const client = makeScriptedClient([[{ delta: "Hello" }, { delta: " world" }]]);
  const runtime = new AgentRuntime({ client });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const kinds = chunks.map((c) => c.kind);
  assert.deepStrictEqual(kinds, ["delta", "delta", "round_complete", "complete"]);

  const roundComplete = chunks.find((c) => c.kind === "round_complete");
  assert.ok(roundComplete && roundComplete.kind === "round_complete");
  assert.equal(roundComplete.content, "Hello world");
  assert.deepStrictEqual(roundComplete.content_blocks, [{ type: "text", text: "Hello world" }]);
});

test("runtime: tool-use round → executor → next round → complete", async () => {
  // Round 1: text + tool_use(Read). Round 2: terminal text. Verifies the loop
  // executes the tool, surfaces a tool_result chunk, and continues to a
  // second SDK call that completes normally.
  const client = makeScriptedClient([
    [{ delta: "Reading." }, { tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } }],
    [{ delta: "Done." }],
  ]);
  const calls: Array<{ tool_name: string; input: Record<string, unknown> }> = [];
  const toolExecutor: ToolExecutor = async ({ tool_name, input }) => {
    calls.push({ tool_name, input });
    return { is_error: false, content: "// foo.ts contents" };
  };
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "Read file", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const kinds = chunks.map((c) => c.kind);
  assert.deepStrictEqual(kinds, [
    "delta", // Reading.
    "round_complete", // round 1: text + tool_use
    "tool_result", // executor result
    "delta", // Done.
    "round_complete", // round 2: terminal text
    "complete",
  ]);

  assert.deepStrictEqual(calls, [{ tool_name: "Read", input: { path: "/w/foo.ts" } }]);

  const toolResult = chunks.find((c) => c.kind === "tool_result");
  assert.ok(toolResult && toolResult.kind === "tool_result");
  assert.equal(toolResult.tool_use_id, "tu1");
  assert.equal(toolResult.is_error, false);
  assert.equal(toolResult.content, "// foo.ts contents");
});

test("runtime: multiple tool_use blocks in one round execute serially in script order", async () => {
  const client = makeScriptedClient([
    [
      { tool_use: { id: "a", name: "Read", input: { path: "/w/a.ts" } } },
      { tool_use: { id: "b", name: "Read", input: { path: "/w/b.ts" } } },
    ],
    [{ delta: "ok" }],
  ]);
  const order: string[] = [];
  const toolExecutor: ToolExecutor = async ({ input }) => {
    order.push((input as { path: string }).path);
    return { is_error: false, content: `read ${(input as { path: string }).path}` };
  };
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  assert.deepStrictEqual(order, ["/w/a.ts", "/w/b.ts"]);
  const toolResults = chunks.filter((c) => c.kind === "tool_result");
  assert.equal(toolResults.length, 2);
  assert.equal((toolResults[0] as { tool_use_id: string }).tool_use_id, "a");
  assert.equal((toolResults[1] as { tool_use_id: string }).tool_use_id, "b");
});

test("runtime: executor returning is_error surfaces is_error in tool_result chunk", async () => {
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/etc/passwd" } } }],
    [{ delta: "I can't read that." }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({
    is_error: true,
    content: "denied: path outside workspace",
  });
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const tr = chunks.find((c) => c.kind === "tool_result");
  assert.ok(tr && tr.kind === "tool_result");
  assert.equal(tr.is_error, true);
  assert.equal(tr.content, "denied: path outside workspace");
  // The loop continues — Claude gets the is_error tool_result and produces a
  // terminal text response in round 2. The complete chunk fires.
  assert.ok(chunks.some((c) => c.kind === "complete"));
});

test("runtime: maxToolIterations cap fires error and stops the loop", async () => {
  // Client always returns a tool_use, never terminal text. Without the cap, the
  // loop would never stop.
  const client: AgentClient = {
    async *streamMessage() {
      yield { tool_use: { id: "x", name: "Read", input: { path: "/w/a.ts" } } };
    },
  };
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: "ok" });
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
    maxToolIterations: 3,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const errors = chunks.filter((c): c is Extract<AgentChunkResult, { kind: "error" }> => c.kind === "error");
  assert.equal(errors.length, 1);
  assert.ok(errors[0].error.includes("tool_iteration_limit_exceeded"));
  // After hitting the cap, no `complete` chunk: the task is failed.
  assert.ok(!chunks.some((c) => c.kind === "complete"));
});

test("runtime: tool_use without an executor surfaces error (configuration failure)", async () => {
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } }],
  ]);
  // No toolExecutor passed.
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const err = chunks.find((c) => c.kind === "error");
  assert.ok(err && err.kind === "error");
  assert.equal(err.error, "no_tool_executor");
});

test("runtime: abort during tool execution stops the loop (no more chunks, no complete)", async () => {
  // Long-running tool. The respond loop is consumed in a way that aborts after
  // round 1's round_complete arrives.
  const abortController = new AbortController();
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/big.ts" } } }],
    [{ delta: "should not reach" }],
  ]);
  const toolExecutor: ToolExecutor = async () => {
    // Simulate slow IO — give the test time to abort before we return.
    await new Promise((r) => setTimeout(r, 50));
    return { is_error: false, content: "data" };
  };
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });

  // Consume chunks; abort right after we see round_complete (mid-execution).
  const chunks: AgentChunkResult[] = [];
  for await (const c of runtime.respond({
    system: SYSTEM,
    messages: USER_MSG,
    abortSignal: abortController.signal,
  })) {
    chunks.push(c);
    if (c.kind === "round_complete") {
      // Abort while the executor is sleeping. The respond loop's post-execute
      // abort check should fire and exit before yielding tool_result.
      abortController.abort();
    }
  }
  // No complete, no tool_result — the loop bailed cleanly on abort.
  assert.ok(!chunks.some((c) => c.kind === "complete"));
  assert.ok(!chunks.some((c) => c.kind === "tool_result"));
});

test("runtime: agent_disabled when client is null (no constructor-time crash)", async () => {
  const runtime = new AgentRuntime({ client: null });
  assert.equal(runtime.isEnabled(), false);
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  assert.equal(chunks.length, 1);
  assert.deepStrictEqual(chunks[0], { kind: "error", error: "agent_disabled" });
});

test("runtime: caller's messages array is not mutated by the tool-use loop", async () => {
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } }],
    [{ delta: "ok" }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: "data" });
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const initial = [...USER_MSG];
  const passed = [...USER_MSG];
  await collect(runtime.respond({ system: SYSTEM, messages: passed }));
  assert.deepStrictEqual(passed, initial, "caller's messages must not be mutated");
});

test("runtime: tool_result content is surfaced verbatim (no truncation in this layer)", async () => {
  const big = "x".repeat(10_000);
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/big.ts" } } }],
    [{ delta: "ok" }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: big });
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const tr = chunks.find((c) => c.kind === "tool_result");
  assert.ok(tr && tr.kind === "tool_result");
  assert.equal(tr.content, big, "runtime should pass tool output through; truncation belongs in tool handlers, not the runtime");
});

test("runtime: second SDK call carries the assistant turn + matching tool_results", async () => {
  // Without this, a regression that drops messages.push for the user-side
  // tool_result turn would still pass every chunk-shape assertion — the
  // second round still fires, just with an API-rejecting messages array.
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } }],
    [{ delta: "ok" }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: "// foo.ts contents" });
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));

  assert.equal(client._calls.length, 2);
  // First call: just the user turn.
  assert.equal(client._calls[0].messages.length, 1);
  // Second call: original user + assistant(tool_use) + user(tool_result).
  assert.equal(client._calls[1].messages.length, 3);
  assert.equal(client._calls[1].messages[1].role, "assistant");
  const assistantContent = client._calls[1].messages[1].content as ContentBlock[];
  assert.ok(Array.isArray(assistantContent));
  assert.ok(assistantContent.some((b) => b.type === "tool_use" && b.id === "tu1"));
  assert.equal(client._calls[1].messages[2].role, "user");
  const userContent = client._calls[1].messages[2].content as ContentBlock[];
  assert.ok(Array.isArray(userContent));
  assert.ok(userContent.some((b) => b.type === "tool_result" && b.tool_use_id === "tu1"));
});

test("runtime: throwing tool executor surfaces is_error tool_result, loop continues", async () => {
  // A handler that crashes (e.g., uncaught fs error) must not escape the
  // runtime generator. Instead, attribute the failure to the specific tool
  // and let Claude see the is_error result so it can recover or apologize.
  const client = makeScriptedClient([
    [{ tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } }],
    [{ delta: "Sorry, that failed." }],
  ]);
  const toolExecutor: ToolExecutor = async () => {
    throw new Error("disk_io_failed");
  };
  const runtime = new AgentRuntime({
    client,
    tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const tr = chunks.find((c) => c.kind === "tool_result");
  assert.ok(tr && tr.kind === "tool_result");
  assert.equal(tr.is_error, true);
  assert.ok(tr.content.includes("Read"), "error content should attribute to the tool name");
  assert.ok(tr.content.includes("disk_io_failed"), "error content should include the underlying message");
  // The loop continued — Claude got the is_error result and produced terminal text.
  assert.ok(chunks.some((c) => c.kind === "complete"));
});

test("runtime: text_block_end preserves block boundaries when text interleaves with tool_use", async () => {
  // SDK delivers: text("First.") → tool_use(tu1) → text("Then.") → tool_use(tu2)
  // The runtime must produce content_blocks in that exact order. Without the
  // text_block_end boundary, the two text fragments would smash together AND
  // be placed before all tool_use blocks (the previous M3 Phase B bug).
  const client = makeScriptedClient([
    [
      { delta: "First." },
      { text_block_end: true },
      { tool_use: { id: "tu1", name: "Read", input: {} } },
      { delta: "Then." },
      { text_block_end: true },
      { tool_use: { id: "tu2", name: "Edit", input: {} } },
    ],
    [{ delta: "ok" }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: "ok" });
  const runtime = new AgentRuntime({
    client,
    tools: [
      { name: "Read", description: "", input_schema: { type: "object", properties: {} } },
      { name: "Edit", description: "", input_schema: { type: "object", properties: {} } },
    ],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const round1 = chunks.find((c) => c.kind === "round_complete");
  assert.ok(round1 && round1.kind === "round_complete");
  const blocks = round1.content_blocks;
  assert.equal(blocks.length, 4);
  assert.deepStrictEqual(blocks[0], { type: "text", text: "First." });
  assert.equal((blocks[1] as { type: string; id: string }).type, "tool_use");
  assert.equal((blocks[1] as { id: string }).id, "tu1");
  assert.deepStrictEqual(blocks[2], { type: "text", text: "Then." });
  assert.equal((blocks[3] as { id: string }).id, "tu2");
});

test("runtime: round_complete content_blocks preserve text-then-tool order matching SDK output", async () => {
  // SDK delivers text deltas before tool_use blocks within a round. The
  // round_complete content_blocks must reflect that order so the assistant
  // turn round-trips correctly into the next API call.
  const client = makeScriptedClient([
    [
      { delta: "Reading file. " },
      { delta: "Then editing." },
      { tool_use: { id: "tu1", name: "Read", input: {} } },
      { tool_use: { id: "tu2", name: "Edit", input: {} } },
    ],
    [{ delta: "done" }],
  ]);
  const toolExecutor: ToolExecutor = async () => ({ is_error: false, content: "ok" });
  const runtime = new AgentRuntime({
    client,
    tools: [
      { name: "Read", description: "", input_schema: { type: "object", properties: {} } },
      { name: "Edit", description: "", input_schema: { type: "object", properties: {} } },
    ],
    toolExecutor,
  });
  const chunks = await collect(runtime.respond({ system: SYSTEM, messages: USER_MSG }));
  const round1 = chunks.find((c) => c.kind === "round_complete");
  assert.ok(round1 && round1.kind === "round_complete");
  const blocks: ContentBlock[] = round1.content_blocks;
  assert.equal(blocks.length, 3, "one combined text block + two tool_use blocks");
  assert.deepStrictEqual(blocks[0], { type: "text", text: "Reading file. Then editing." });
  assert.equal((blocks[1] as { id: string }).id, "tu1");
  assert.equal((blocks[2] as { id: string }).id, "tu2");
});
