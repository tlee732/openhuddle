// Folds session events into Anthropic API messages.
// Pure, testable.
//
// - Human messages → user role with [nickname] prefix
// - Past agent messages → assistant role with [claude] prefix
// - Participant joins/leaves → inline annotations in user role (helps Claude
//   understand who's in the room and when)
// - Tool calls → assistant role with structured content blocks
// - Tool results → user role with tool_result blocks (must immediately follow
//   the assistant turn that issued the matching tool_use)
// - The Anthropic API requires alternating user/assistant turns, so consecutive
//   human/system events are merged into one user turn.

import type {
  ContentBlock,
  ContentBlockText,
  ContentBlockToolResult,
  PersistentEvent,
} from "../protocol/events.js";
import { CANCELLED_TOOL_RESULT_SENTINEL } from "./contentBlocks.js";

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

type UserBlock = ContentBlockText | ContentBlockToolResult;

export function buildMessageHistory(events: PersistentEvent[]): AnthropicMessage[] {
  const turns: AnthropicMessage[] = [];
  let userBlocks: UserBlock[] = [];
  // tool_use ids from the most recent assistant turn that haven't yet seen a
  // matching agent_tool_result. If a task is cancelled mid-tool, the next
  // user-turn flush synthesizes is_error tool_results so the API doesn't reject
  // an assistant turn with dangling tool_use blocks.
  const pendingToolUseIds = new Set<string>();

  const flushUser = (): void => {
    const synthesized: ContentBlockToolResult[] = [];
    for (const id of pendingToolUseIds) {
      synthesized.push({
        type: "tool_result",
        tool_use_id: id,
        content: CANCELLED_TOOL_RESULT_SENTINEL,
        is_error: true,
      });
    }
    pendingToolUseIds.clear();

    const toolResults = userBlocks.filter((b): b is ContentBlockToolResult => b.type === "tool_result");
    const textBlocks = userBlocks.filter((b): b is ContentBlockText => b.type === "text");
    userBlocks = [];

    if (synthesized.length === 0 && toolResults.length === 0 && textBlocks.length === 0) return;

    // Fast path: no tool blocks → string content. Preserves the wire shape that
    // the chat-only path uses, so existing downstream consumers don't have to
    // distinguish array vs. string.
    if (synthesized.length === 0 && toolResults.length === 0) {
      turns.push({ role: "user", content: textBlocks.map((b) => b.text).join("\n\n") });
      return;
    }

    turns.push({ role: "user", content: [...synthesized, ...toolResults, ...textBlocks] });
  };

  for (const ev of events) {
    switch (ev.type) {
      case "human_message":
        userBlocks.push({ type: "text", text: `[${ev.nickname}] ${ev.content}` });
        break;
      case "participant_joined":
        userBlocks.push({ type: "text", text: `[system] ${ev.nickname} joined` });
        break;
      case "participant_left":
        userBlocks.push({ type: "text", text: `[system] ${ev.nickname} left` });
        break;
      case "agent_tool_result":
        userBlocks.push({
          type: "tool_result",
          tool_use_id: ev.tool_use_id,
          content: ev.content,
          ...(ev.is_error ? { is_error: true } : {}),
        });
        pendingToolUseIds.delete(ev.tool_use_id);
        break;
      case "agent_message_complete":
        flushUser();
        if (ev.content_blocks && ev.content_blocks.length > 0) {
          // Asymmetric with the user-side fast-path: assistant turns keep the
          // structured array even when all blocks are text. The producer
          // (runtime) builds content_blocks atomically from a single SDK
          // response, so trusting the producer's shape avoids invented
          // collapses; the user side accumulates across events and benefits
          // from collapsing back to the legacy string form for chat-only flows.
          turns.push({ role: "assistant", content: ev.content_blocks });
          for (const block of ev.content_blocks) {
            if (block.type === "tool_use") pendingToolUseIds.add(block.id);
          }
        } else {
          turns.push({ role: "assistant", content: ev.content });
        }
        break;
      case "agent_task_cancelled":
        // No flushUser here when partial_content is empty: the trailing
        // flushUser at end-of-events is the safety net that catches dangling
        // pendingToolUseIds. A future per-event observer that consumed
        // pendingToolUseIds before that trailing flush would need to call
        // flushUser unconditionally here.
        if (ev.partial_content && ev.partial_content.length > 0) {
          flushUser();
          turns.push({ role: "assistant", content: `${ev.partial_content}\n\n[response cancelled]` });
        }
        break;
      // Skip session_created, agent_task_queued/started/failed, artifact_updated —
      // meta-only or state-only, not part of the API conversation.
      case "session_created":
      case "agent_task_queued":
      case "agent_task_started":
      case "agent_task_failed":
      case "artifact_updated":
        break;
    }
  }

  flushUser();

  // Anthropic requires the conversation to start with a user turn.
  // If somehow it doesn't (shouldn't happen, but defensive), prepend an empty user turn.
  if (turns.length === 0 || turns[0].role !== "user") {
    turns.unshift({ role: "user", content: "(no prior messages)" });
  }

  return turns;
}
