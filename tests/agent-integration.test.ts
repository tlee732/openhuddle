// End-to-end integration test for the M3 tool-use pipeline. Real Session +
// EventLog + AgentQueue + AgentRuntime + ToolExecutor; only the Anthropic SDK
// is mocked (so no API calls). Verifies the full multi-round flow:
// human → @claude → Read → Edit → artifact_updated → terminal text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentQueue, type QueuedTask } from "../src/agent/queue.ts";
import { AgentRuntime, type AgentClient } from "../src/agent/runtime.ts";
import { Session } from "../src/server/session.ts";
import { EventLog } from "../src/server/event-log.ts";
import { createToolExecutor, TOOL_DEFINITIONS } from "../src/agent/tools.ts";
import type { Event, ContentBlock } from "../src/protocol/events.ts";
import { tempDir } from "./helpers.ts";

test("integration (M3): @claude → Read source → Edit artifact → terminal text → events broadcast in order", async () => {
  const ws = tempDir();
  try {
    // Workspace has one source file the model will read; artifact starts as a
    // bare draft the model will edit.
    const sourcePath = join(ws.path, "feature.md");
    await writeFile(sourcePath, "feature requirements:\n- auth\n- profile\n", "utf8");
    const artifact = join(ws.path, "prd.md");
    await writeFile(artifact, "# PRD\n\n(draft)", "utf8");

    const log = new EventLog(join(ws.path, "events.jsonl"));
    await log.open();
    const session = new Session({
      sessionId: "s",
      workspace: ws.path,
      artifact,
      token: "t",
      log,
    });
    await session.appendSessionCreated();

    // Recorder subscriber captures every broadcast for assertions.
    const recorded: Event[] = [];
    session.addParticipant("c-rec", "rec", { send: (e) => recorded.push(e) });

    // Mocked AgentClient scripts 3 rounds.
    let call = 0;
    const client: AgentClient = {
      async *streamMessage() {
        call++;
        if (call === 1) {
          yield { delta: "Reading the requirements." };
          yield { text_block_end: true };
          yield {
            tool_use: {
              id: "tu-read",
              name: "Read",
              input: { path: sourcePath },
            },
          };
        } else if (call === 2) {
          yield { delta: "Got it, drafting the PRD." };
          yield { text_block_end: true };
          yield {
            tool_use: {
              id: "tu-edit",
              name: "Edit",
              input: {
                file_path: artifact,
                old_string: "(draft)",
                new_string: "# Auth\n\n# Profile",
              },
            },
          };
        } else {
          yield { delta: "Done — PRD outline drafted from feature.md." };
        }
      },
    };

    const toolExecutor = createToolExecutor({
      workspace: ws.path,
      artifact,
      onArtifactUpdated: async (content) => {
        await session.appendAndBroadcast({ type: "artifact_updated", content });
      },
    });
    const runtime = new AgentRuntime({
      client,
      tools: TOOL_DEFINITIONS,
      toolExecutor,
    });
    const queue = new AgentQueue(session, runtime);

    const task: QueuedTask = {
      task_id: "task-1",
      triggered_by_seq: 0,
      triggered_by_nickname: "alice",
      system: "you are claude",
      messages: [{ role: "user", content: "[alice] @claude please draft the PRD from feature.md" }],
    };
    await queue.enqueue(task);
    await queue.drain();
    await session.drain();
    await log.close();

    // === Assertions ===

    const types = recorded.map((e) => (e as { type: string }).type);

    // Sequence: queued → started → 3 rounds of (chunks → message_complete) interleaved
    // with tool_results and an artifact_updated.
    assert.ok(types.includes("agent_task_queued"));
    assert.ok(types.includes("agent_task_started"));

    const messageCompletes = recorded.filter(
      (e) => (e as { type?: string }).type === "agent_message_complete",
    ) as Array<{ task_id: string; content: string; content_blocks?: ContentBlock[] }>;
    assert.equal(messageCompletes.length, 3, "three rounds → three agent_message_complete events");

    // Round 1: text + Read tool_use
    const r1Blocks = messageCompletes[0].content_blocks ?? [];
    assert.equal(r1Blocks.length, 2);
    assert.equal(r1Blocks[0].type, "text");
    assert.equal((r1Blocks[0] as { text: string }).text, "Reading the requirements.");
    assert.equal(r1Blocks[1].type, "tool_use");
    assert.equal((r1Blocks[1] as { id: string }).id, "tu-read");

    // Round 2: text + Edit tool_use
    const r2Blocks = messageCompletes[1].content_blocks ?? [];
    assert.equal(r2Blocks.length, 2);
    assert.equal((r2Blocks[1] as { id: string }).id, "tu-edit");

    // Round 3: terminal text only — this is what tells the web reducer to drop
    // the task from agentTasks (no tool_use → terminal).
    const r3Blocks = messageCompletes[2].content_blocks ?? [];
    assert.equal(r3Blocks.length, 1);
    assert.equal(r3Blocks[0].type, "text");
    assert.ok(messageCompletes[2].content.includes("Done"));

    // tool_results: Read first (with file content), then Edit (status line).
    const toolResults = recorded.filter(
      (e) => (e as { type?: string }).type === "agent_tool_result",
    ) as Array<{ tool_use_id: string; tool_name: string; is_error: boolean; content: string }>;
    assert.equal(toolResults.length, 2);
    assert.equal(toolResults[0].tool_use_id, "tu-read");
    assert.equal(toolResults[0].tool_name, "Read");
    assert.equal(toolResults[0].is_error, false);
    assert.ok(toolResults[0].content.includes("auth"), "Read tool_result must carry file contents");
    assert.equal(toolResults[1].tool_use_id, "tu-edit");
    assert.equal(toolResults[1].is_error, false);
    assert.ok(toolResults[1].content.includes("1 occurrence replaced"));

    // artifact_updated fired exactly once (after Edit), with the new content.
    const artifactUpdates = recorded.filter(
      (e) => (e as { type?: string }).type === "artifact_updated",
    ) as Array<{ content: string }>;
    assert.equal(artifactUpdates.length, 1);
    assert.equal(artifactUpdates[0].content, "# PRD\n\n# Auth\n\n# Profile");

    // Disk state matches what we broadcast.
    assert.equal(await readFile(artifact, "utf8"), "# PRD\n\n# Auth\n\n# Profile");

    // Ordering: each tool_result must come AFTER the message_complete that
    // issued the matching tool_use. The reducer's pending-tool-use tracking
    // depends on this strict ordering.
    const idxR1Complete = recorded.findIndex(
      (e) => (e as { type?: string }).type === "agent_message_complete" &&
        ((e as { content_blocks?: ContentBlock[] }).content_blocks?.some(
          (b) => b.type === "tool_use" && b.id === "tu-read",
        ) ?? false),
    );
    const idxReadResult = recorded.findIndex(
      (e) => (e as { type?: string }).type === "agent_tool_result" &&
        (e as { tool_use_id?: string }).tool_use_id === "tu-read",
    );
    assert.ok(idxR1Complete >= 0 && idxReadResult > idxR1Complete, "Read tool_result must follow round 1's message_complete");

    const idxR2Complete = recorded.findIndex(
      (e) => (e as { type?: string }).type === "agent_message_complete" &&
        ((e as { content_blocks?: ContentBlock[] }).content_blocks?.some(
          (b) => b.type === "tool_use" && b.id === "tu-edit",
        ) ?? false),
    );
    const idxEditResult = recorded.findIndex(
      (e) => (e as { type?: string }).type === "agent_tool_result" &&
        (e as { tool_use_id?: string }).tool_use_id === "tu-edit",
    );
    const idxArtifact = recorded.findIndex(
      (e) => (e as { type?: string }).type === "artifact_updated",
    );
    assert.ok(idxR2Complete >= 0 && idxEditResult > idxR2Complete, "Edit tool_result must follow round 2's message_complete");
    // artifact_updated fires inside the Edit handler's onArtifactUpdated callback,
    // which runs BEFORE the executor's ToolExecutorResult is returned to the
    // runtime — so it lands before the corresponding agent_tool_result.
    assert.ok(idxArtifact < idxEditResult, "artifact_updated must fire before the Edit tool_result it caused");

    // Server-side Session also tracks the latest artifact.
    assert.equal(session.getArtifactContent(), "# PRD\n\n# Auth\n\n# Profile");

    // Sanity: the on-disk JSONL log carries every persistent event in order.
    const logBytes = await readFile(join(ws.path, "events.jsonl"), "utf8");
    const logLines = logBytes.split("\n").filter((l) => l.length > 0);
    const logTypes = logLines.map((l) => JSON.parse(l).type);
    // Count per-type so order-shuffles or drops surface.
    const count = (t: string): number => logTypes.filter((x) => x === t).length;
    assert.equal(count("session_created"), 1);
    assert.equal(count("agent_task_queued"), 1);
    assert.equal(count("agent_task_started"), 1);
    assert.equal(count("agent_message_complete"), 3);
    assert.equal(count("agent_tool_result"), 2);
    assert.equal(count("artifact_updated"), 1);
  } finally {
    ws.cleanup();
  }
});

test("integration (M3): tool denied by hook produces is_error tool_result that Claude can recover from", async () => {
  // Verifies the unhappy path: model tries to Read outside the workspace,
  // the hook denies, and the next round can still complete normally.
  const ws = tempDir();
  const outside = tempDir();
  try {
    await writeFile(join(outside.path, "secret"), "shh", "utf8");
    const artifact = join(ws.path, "prd.md");
    await writeFile(artifact, "draft", "utf8");

    const log = new EventLog(join(ws.path, "events.jsonl"));
    await log.open();
    const session = new Session({
      sessionId: "s",
      workspace: ws.path,
      artifact,
      token: "t",
      log,
    });
    await session.appendSessionCreated();
    const recorded: Event[] = [];
    session.addParticipant("c-rec", "rec", { send: (e) => recorded.push(e) });

    let call = 0;
    const client: AgentClient = {
      async *streamMessage() {
        call++;
        if (call === 1) {
          yield {
            tool_use: {
              id: "tu-naughty",
              name: "Read",
              input: { path: join(outside.path, "secret") },
            },
          };
        } else {
          yield { delta: "Sorry, I can't read that." };
        }
      },
    };

    const runtime = new AgentRuntime({
      client,
      tools: TOOL_DEFINITIONS,
      toolExecutor: createToolExecutor({ workspace: ws.path, artifact }),
    });
    const queue = new AgentQueue(session, runtime);
    await queue.enqueue({
      task_id: "task-deny",
      triggered_by_seq: 0,
      triggered_by_nickname: "alice",
      system: "you are claude",
      messages: [{ role: "user", content: "[alice] read /etc/passwd" }],
    });
    await queue.drain();
    await session.drain();
    await log.close();

    // The denied call surfaces as an is_error tool_result with the hook's reason.
    const toolResults = recorded.filter(
      (e) => (e as { type?: string }).type === "agent_tool_result",
    ) as Array<{ is_error: boolean; content: string }>;
    assert.equal(toolResults.length, 1);
    assert.equal(toolResults[0].is_error, true);
    assert.ok(toolResults[0].content.includes("outside workspace"));

    // Loop continues; round 2 produces terminal text and the task succeeds.
    const completes = recorded.filter(
      (e) => (e as { type?: string }).type === "agent_message_complete",
    );
    assert.equal(completes.length, 2);

    // No artifact_updated: nothing was written.
    const updates = recorded.filter((e) => (e as { type?: string }).type === "artifact_updated");
    assert.equal(updates.length, 0);
    assert.equal(await readFile(artifact, "utf8"), "draft", "artifact must not be touched");
    // The secret was never read into chat.
    assert.ok(!recorded.some((e) => JSON.stringify(e).includes("shh")));
  } finally {
    ws.cleanup();
    outside.cleanup();
  }
});

