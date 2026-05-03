// Single-worker FIFO agent task queue with cancellation + per-session rate limit.
//
// Lifecycle of a task:
//   enqueue → agent_task_queued → (worker picks up) → agent_task_started →
//     stream → agent_message_complete | agent_task_failed | agent_task_cancelled

import type { AgentRuntime } from "./runtime.js";
import type { Session } from "../server/session.js";
import type { AnthropicMessage } from "./messageHistory.js";

export interface QueuedTask {
  task_id: string;
  triggered_by_seq: number;
  triggered_by_nickname: string;
  system: string;
  messages: AnthropicMessage[];
}

interface RunningTask {
  task: QueuedTask;
  abort: AbortController;
  accumulated: string;
  cancelledBy: string | null;
}

interface QueuedSlot {
  task: QueuedTask;
  cancelled: boolean;
  cancelledBy: string | null;
}

export interface RateLimitConfig {
  max: number;
  windowMs: number;
}

const DEFAULT_RATE_LIMIT: RateLimitConfig = { max: 20, windowMs: 60_000 };

export class AgentQueue {
  private slots: QueuedSlot[] = [];
  private running: RunningTask | null = null;
  private taskTimestamps: number[] = [];
  private readonly rateLimit: RateLimitConfig;

  constructor(
    private session: Session,
    private runtime: AgentRuntime,
    rateLimit: RateLimitConfig = DEFAULT_RATE_LIMIT,
  ) {
    this.rateLimit = rateLimit;
  }

  isRateLimited(): boolean {
    const now = Date.now();
    this.taskTimestamps = this.taskTimestamps.filter((t) => now - t < this.rateLimit.windowMs);
    return this.taskTimestamps.length >= this.rateLimit.max;
  }

  // Enqueue a new task. Caller should have already checked isRateLimited()
  // and surfaced an error to the originating client; we record the timestamp
  // here so the rate-limit window is consistent with what's been admitted.
  async enqueue(task: QueuedTask): Promise<void> {
    this.taskTimestamps.push(Date.now());
    this.slots.push({ task, cancelled: false, cancelledBy: null });
    await this.session.appendAndBroadcast({
      type: "agent_task_queued",
      task_id: task.task_id,
      kind: "response",
      triggered_by_seq: task.triggered_by_seq,
      triggered_by_nickname: task.triggered_by_nickname,
    });
    void this.tick();
  }

  // Cancel by task_id. Returns whether something actually happened (so the
  // dispatch caller can surface task_not_found if appropriate).
  cancel(task_id: string, cancelledBy: string): "queued_removed" | "running_aborted" | "not_found" {
    const idx = this.slots.findIndex((s) => s.task.task_id === task_id && !s.cancelled);
    if (idx >= 0) {
      const [removed] = this.slots.splice(idx, 1);
      removed.cancelled = true;
      // Emit synchronously so the queue order is consistent with broadcast order.
      void this.session.appendAndBroadcast({
        type: "agent_task_cancelled",
        task_id,
        cancelled_by_nickname: cancelledBy,
      });
      return "queued_removed";
    }
    if (this.running && this.running.task.task_id === task_id) {
      this.running.cancelledBy = cancelledBy;
      this.running.abort.abort();
      // The running loop's catch handler emits agent_task_cancelled with partial.
      return "running_aborted";
    }
    return "not_found";
  }

  // Wait until queue + current task are drained — for shutdown / tests.
  async drain(): Promise<void> {
    while (this.running !== null || this.slots.length > 0) {
      await new Promise<void>((r) => setTimeout(r, 5));
    }
  }

  private async tick(): Promise<void> {
    if (this.running !== null) return;
    while (this.slots.length > 0) {
      const slot = this.slots.shift();
      if (!slot || slot.cancelled) continue; // dropped while queued
      await this.runOne(slot.task);
    }
  }

  private async runOne(task: QueuedTask): Promise<void> {
    const abort = new AbortController();
    const running: RunningTask = {
      task,
      abort,
      accumulated: "",
      cancelledBy: null,
    };
    this.running = running;
    try {
      await this.session.appendAndBroadcast({
        type: "agent_task_started",
        task_id: task.task_id,
      });

      let completed = false;
      let failed = false;
      try {
        for await (const chunk of this.runtime.respond({
          system: task.system,
          messages: task.messages,
          abortSignal: abort.signal,
        })) {
          if (chunk.kind === "delta") {
            // The accumulated buffer is what we attach to a cancellation event
            // as `partial_content`. It only ever holds the in-flight round's
            // text; the reset on `round_complete` (below) drops it once that
            // round is durably persisted.
            running.accumulated += chunk.delta;
            this.session.broadcastEphemeral({
              type: "agent_chunk",
              ts: Date.now(),
              task_id: task.task_id,
              delta: chunk.delta,
            });
          } else if (chunk.kind === "round_complete") {
            // One Claude utterance is done; persist it. Multi-round tasks fire
            // this multiple times. The terminal `complete` chunk later signals
            // task done. Reset the accumulator so a cancellation in the next
            // round only carries that round's partial text.
            await this.session.appendAndBroadcast({
              type: "agent_message_complete",
              task_id: task.task_id,
              content: chunk.content,
              content_blocks: chunk.content_blocks,
            });
            running.accumulated = "";
          } else if (chunk.kind === "tool_result") {
            await this.session.appendAndBroadcast({
              type: "agent_tool_result",
              task_id: task.task_id,
              tool_use_id: chunk.tool_use_id,
              tool_name: chunk.tool_name,
              is_error: chunk.is_error,
              content: chunk.content,
            });
          } else if (chunk.kind === "complete") {
            completed = true;
          } else if (chunk.kind === "error") {
            failed = true;
            await this.session.appendAndBroadcast({
              type: "agent_task_failed",
              task_id: task.task_id,
              error: chunk.error,
            });
          }
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          failed = true;
          await this.session.appendAndBroadcast({
            type: "agent_task_failed",
            task_id: task.task_id,
            error: (e as Error).message,
          });
        }
      }

      if (!completed && !failed) {
        // Loop exited without yielding complete/error — must be cancellation.
        await this.session.appendAndBroadcast({
          type: "agent_task_cancelled",
          task_id: task.task_id,
          cancelled_by_nickname: running.cancelledBy ?? "unknown",
          ...(running.accumulated.length > 0 ? { partial_content: running.accumulated } : {}),
        });
      }
    } finally {
      this.running = null;
    }
  }
}
