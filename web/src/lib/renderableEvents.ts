// Predicate / counter for "events that show up in the transcript". Used by
// MessageList's auto-scroll dependency so background events don't scroll the
// page. artifact_updated is the canonical example: it grows the events array
// (replay correctness) but renders to the artifact panel, not the transcript.

import type { PersistentEvent } from "../types";

// Exhaustive switch (no default branch) so adding a new PersistentEvent variant
// requires an explicit decision here. Mirrors the pattern in MessageItem.tsx,
// which is also exhaustively switched — these two files must stay in sync, since
// the helper exists to prevent the auto-scroll from firing on events that
// MessageItem doesn't render.
export function isRenderableInTranscript(e: PersistentEvent): boolean {
  switch (e.type) {
    case "artifact_updated":
      // Renders to the artifact panel, not the transcript.
      return false;
    case "human_message":
    case "agent_message_complete":
    case "agent_task_failed":
    case "agent_task_cancelled":
    case "participant_joined":
    case "participant_left":
    case "session_created":
    case "agent_tool_result":
      return true;
    case "agent_task_queued":
    case "agent_task_started":
      // MessageItem returns null for these (status surfaces via the
      // AgentTaskIndicator at the bottom). They DO scroll the transcript on
      // purpose: the user just sent @claude, the indicator appears, the page
      // pins to bottom so they can watch it.
      return true;
  }
}

export function countRenderableInTranscript(events: PersistentEvent[]): number {
  let n = 0;
  for (const e of events) {
    if (isRenderableInTranscript(e)) n++;
  }
  return n;
}
