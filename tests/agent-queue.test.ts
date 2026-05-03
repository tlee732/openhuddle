// Tests the AgentQueue with a mocked runtime so no real Anthropic API call happens.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { AgentQueue, type QueuedTask } from "../src/agent/queue.ts";
import { AgentRuntime, type AgentClient } from "../src/agent/runtime.ts";
import { Session } from "../src/server/session.ts";
import { EventLog } from "../src/server/event-log.ts";
import type { Event, PersistentEvent } from "../src/protocol/events.ts";
import { tempDir, waitFor } from "./helpers.ts";

function makeStreamingClient(chunks: string[], opts: { delayMs?: number; throwError?: string } = {}): AgentClient {
  return {
    async *streamMessage(input) {
      if (opts.throwError) throw new Error(opts.throwError);
      for (const chunk of chunks) {
        if (input.abortSignal?.aborted) return;
        if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
        yield { delta: chunk };
      }
      yield { finished: true };
    },
  };
}

interface Harness {
  session: Session;
  events: Event[];
  cleanup: () => Promise<void>;
}

async function makeHarness(): Promise<Harness> {
  const dir = tempDir();
  const log = new EventLog(join(dir.path, "events.jsonl"));
  await log.open();
  const session = new Session({
    sessionId: "t",
    workspace: "/w",
    artifact: "/a/artifact.md",
    token: "token",
    log,
  });
  const events: Event[] = [];
  // Subscribe to all events for assertion.
  session.addParticipant("c-recorder", "recorder", { send: (e) => events.push(e) });
  return {
    session,
    events,
    cleanup: async () => {
      await log.close();
      dir.cleanup();
    },
  };
}

function buildTask(task_id: string, triggered_by_seq = 0, triggered_by_nickname = "alice"): QueuedTask {
  return {
    task_id,
    triggered_by_seq,
    triggered_by_nickname,
    system: "system prompt",
    messages: [{ role: "user", content: "[alice] hi" }],
  };
}

function eventTypes(events: Event[]): string[] {
  return events.map((e) => (e as { type: string }).type);
}

test("agent-queue: enqueue → queued → started → chunks → complete", async () => {
  const h = await makeHarness();
  try {
    const runtime = new AgentRuntime({ client: makeStreamingClient(["Hello", " world"]) });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("t1"));
    await queue.drain();

    const types = eventTypes(h.events);
    assert.ok(types.includes("agent_task_queued"));
    assert.ok(types.includes("agent_task_started"));
    assert.ok(types.includes("agent_chunk"));
    assert.ok(types.includes("agent_message_complete"));

    const completeEv = h.events.find((e) => (e as { type: string }).type === "agent_message_complete");
    assert.equal((completeEv as { content: string }).content, "Hello world");
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: cancel of queued task removes it before worker picks up", async () => {
  const h = await makeHarness();
  try {
    // Slow first task so the second has a chance to be queued and cancelled before running.
    const runtime = new AgentRuntime({
      client: makeStreamingClient(["slow"], { delayMs: 30 }),
    });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("t1"));
    await queue.enqueue(buildTask("t2", 1, "bob"));
    queue.cancel("t2", "carol");
    await queue.drain();

    const cancelled = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_cancelled" && (e as { task_id: string }).task_id === "t2",
    );
    assert.ok(cancelled, "t2 must be cancelled");
    assert.equal((cancelled as { cancelled_by_nickname: string }).cancelled_by_nickname, "carol");
    // t2 should NOT have started
    const t2Started = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_started" && (e as { task_id: string }).task_id === "t2",
    );
    assert.ok(!t2Started, "t2 must not have started before cancellation");
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: cancel of running task aborts mid-stream and includes partial content", async () => {
  const h = await makeHarness();
  try {
    let running = false;
    const runtime = new AgentRuntime({
      client: {
        async *streamMessage(input) {
          running = true;
          yield { delta: "partial " };
          // wait long enough for cancel to fire
          await new Promise((r) => setTimeout(r, 200));
          if (input.abortSignal?.aborted) return;
          yield { delta: "more" };
          yield { finished: true };
        },
      },
    });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("t1"));

    await waitFor(() => running);
    // Allow a chunk to accumulate
    await new Promise((r) => setTimeout(r, 30));
    queue.cancel("t1", "alice");
    await queue.drain();

    const cancelled = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_cancelled",
    ) as { partial_content?: string; cancelled_by_nickname: string } | undefined;
    assert.ok(cancelled, "cancellation event must be emitted");
    assert.equal(cancelled!.cancelled_by_nickname, "alice");
    assert.ok(cancelled!.partial_content, "partial content must be present after streaming started");
    assert.ok(cancelled!.partial_content!.includes("partial"));
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: cancel of unknown task_id returns not_found, no event emitted", async () => {
  const h = await makeHarness();
  try {
    const runtime = new AgentRuntime({ client: makeStreamingClient(["x"]) });
    const queue = new AgentQueue(h.session, runtime);
    const result = queue.cancel("never-existed", "alice");
    assert.equal(result, "not_found");
    const cancelled = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_cancelled",
    );
    assert.ok(!cancelled);
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: tasks process FIFO", async () => {
  const h = await makeHarness();
  try {
    const runtime = new AgentRuntime({ client: makeStreamingClient(["x"]) });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("first"));
    await queue.enqueue(buildTask("second"));
    await queue.enqueue(buildTask("third"));
    await queue.drain();

    const completes = h.events
      .filter((e) => (e as { type?: string }).type === "agent_message_complete")
      .map((e) => (e as { task_id: string }).task_id);
    assert.deepStrictEqual(completes, ["first", "second", "third"]);
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: runtime error → agent_task_failed; subsequent tasks still run", async () => {
  const h = await makeHarness();
  try {
    let calls = 0;
    const runtime = new AgentRuntime({
      client: {
        async *streamMessage() {
          calls++;
          if (calls === 1) throw new Error("api went poof");
          yield { delta: "ok" };
          yield { finished: true };
        },
      },
    });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("t1"));
    await queue.enqueue(buildTask("t2"));
    await queue.drain();

    const failed = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_failed" && (e as { task_id: string }).task_id === "t1",
    ) as { error: string } | undefined;
    assert.ok(failed);
    assert.ok(failed!.error.includes("poof"));

    const t2Complete = h.events.find(
      (e) => (e as { type?: string }).type === "agent_message_complete" && (e as { task_id: string }).task_id === "t2",
    );
    assert.ok(t2Complete, "t2 must complete despite t1 failure");
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: rate limit reports correctly without admitting requests beyond cap", async () => {
  const h = await makeHarness();
  try {
    const runtime = new AgentRuntime({ client: makeStreamingClient(["x"]) });
    const queue = new AgentQueue(h.session, runtime, { max: 2, windowMs: 1000 });
    await queue.enqueue(buildTask("t1"));
    await queue.enqueue(buildTask("t2"));
    assert.equal(queue.isRateLimited(), true, "after 2 tasks, rate limit should kick in");
    await queue.drain();
  } finally {
    await h.cleanup();
  }
});

test("agent-queue (M3): multi-round task persists agent_message_complete then agent_tool_result in order, before next round's complete", async () => {
  // Locks in the persistence ordering invariant: each round's agent_message_complete
  // must land BEFORE the agent_tool_result events for the tool_use blocks it
  // issued. A reorder would put dangling tool_use ids into the message-history
  // reducer's pending set in the wrong order and silently corrupt resume.
  const h = await makeHarness();
  try {
    let call = 0;
    const client: AgentClient = {
      async *streamMessage() {
        call++;
        if (call === 1) {
          yield { delta: "Reading. " };
          yield { text_block_end: true };
          yield { tool_use: { id: "tu1", name: "Read", input: { path: "/w/foo.ts" } } };
        } else {
          yield { delta: "Done." };
        }
      },
    };
    const runtime = new AgentRuntime({
      client,
      tools: [{ name: "Read", description: "", input_schema: { type: "object", properties: {} } }],
      toolExecutor: async () => ({ is_error: false, content: "// foo.ts contents" }),
    });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("multi"));
    await queue.drain();

    const types = eventTypes(h.events);
    const msgIdx = types.indexOf("agent_message_complete");
    const toolIdx = types.indexOf("agent_tool_result");
    const lastMsgIdx = types.lastIndexOf("agent_message_complete");
    assert.ok(msgIdx >= 0 && toolIdx >= 0, "both event types must be present");
    assert.ok(msgIdx < toolIdx, "agent_message_complete (round 1) must precede agent_tool_result");
    assert.ok(toolIdx < lastMsgIdx, "agent_tool_result must precede the terminal agent_message_complete (round 2)");

    // Round 1's complete should carry the structured content_blocks with the tool_use.
    const round1Complete = h.events.find(
      (e) => (e as { type?: string; content_blocks?: unknown[] }).type === "agent_message_complete" &&
        (e as { content_blocks?: unknown[] }).content_blocks?.some(
          (b) => (b as { type?: string }).type === "tool_use",
        ),
    ) as { content_blocks: { type: string; id?: string }[] } | undefined;
    assert.ok(round1Complete, "round 1's agent_message_complete must carry tool_use in content_blocks");
    const toolUse = round1Complete!.content_blocks.find((b) => b.type === "tool_use");
    assert.equal(toolUse?.id, "tu1");
  } finally {
    await h.cleanup();
  }
});

test("agent-queue: agent disabled (null client) yields error event, no crash", async () => {
  const h = await makeHarness();
  try {
    const runtime = new AgentRuntime({ client: null });
    const queue = new AgentQueue(h.session, runtime);
    await queue.enqueue(buildTask("t1"));
    await queue.drain();

    const failed = h.events.find(
      (e) => (e as { type?: string }).type === "agent_task_failed",
    ) as { error: string } | undefined;
    assert.ok(failed);
    assert.equal(failed!.error, "agent_disabled");
  } finally {
    await h.cleanup();
  }
});
