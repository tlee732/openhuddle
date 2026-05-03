// Folds session events into Anthropic API messages.
// Pure, testable.
//
// - Human messages → user role with [nickname] prefix
// - Past agent messages → assistant role with [claude] prefix
// - Participant joins/leaves → inline annotations in user role (helps Claude
//   understand who's in the room and when)
// - The Anthropic API requires alternating user/assistant turns, so consecutive
//   human/system events are merged into one user turn.

import type { PersistentEvent } from "../protocol/events.js";

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string;
}

export function buildMessageHistory(events: PersistentEvent[]): AnthropicMessage[] {
  const turns: AnthropicMessage[] = [];
  let userBuf: string[] = [];

  const flushUser = (): void => {
    if (userBuf.length === 0) return;
    turns.push({ role: "user", content: userBuf.join("\n\n") });
    userBuf = [];
  };

  for (const ev of events) {
    switch (ev.type) {
      case "human_message":
        userBuf.push(`[${ev.nickname}] ${ev.content}`);
        break;
      case "participant_joined":
        userBuf.push(`[system] ${ev.nickname} joined`);
        break;
      case "participant_left":
        userBuf.push(`[system] ${ev.nickname} left`);
        break;
      case "agent_message_complete":
        flushUser();
        turns.push({ role: "assistant", content: ev.content });
        break;
      case "agent_task_cancelled":
        if (ev.partial_content && ev.partial_content.length > 0) {
          flushUser();
          turns.push({ role: "assistant", content: `${ev.partial_content}\n\n[response cancelled]` });
        }
        break;
      // Skip session_created, agent_task_queued/started/failed — meta-only, not useful in API context
      case "session_created":
      case "agent_task_queued":
      case "agent_task_started":
      case "agent_task_failed":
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
