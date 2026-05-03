// Pure reducer for the openhuddle session UI state. Exported so it can be
// unit-tested with node --test (no React / no DOM dependency).

import type { Event, Participant, PersistentEvent } from "../types";
import type { WSStatus } from "../lib/wsClient";

export interface AgentTaskUiState {
  status: "queued" | "running";
  triggered_by_nickname: string;
  triggered_by_seq: number;
  partial: string;
}

export interface SessionState {
  status: WSStatus;
  joined: boolean;
  myConnectionId: string | null;
  myNickname: string | null;
  events: PersistentEvent[];
  participants: Participant[];
  joinError: string | null;
  composerError: string | null;
  agentError: string | null;
  replayComplete: boolean;
  lastSeq: number;
  typingByConnId: Record<string, string>;
  agentTasks: Record<string, AgentTaskUiState>;
  // Latest known artifact content. Updated on every `artifact_updated` event;
  // null until the first Edit/Write fires. M3.5 wires the artifact panel to
  // this field. The full content (not patches) is intentional — keeps the
  // reducer state idempotent under replay.
  artifactContent: string | null;
  // The version of artifactContent BEFORE the most recent update. Used by
  // the diff view to render "what changed in the last edit." Null until the
  // second artifact_updated arrives — until then there's no prior version
  // to compare against, and the diff toggle is disabled.
  previousArtifactContent: string | null;
  // Timestamp + seq of the most recent artifact_updated. Used by the artifact
  // panel for "Updated 3:42pm" subtitle and by RightRail for the unread badge.
  // Both null until the first event fires. Tracked alongside `artifactContent`
  // (rather than embedded as `{content, ts, seq} | null`) to avoid breaking
  // existing consumers that read `artifactContent` directly.
  artifactUpdatedAt: number | null;
  artifactSeq: number | null;
}

export type SessionAction =
  | { type: "status"; status: WSStatus }
  | { type: "event"; event: Event }
  | { type: "join_attempt"; nickname: string }
  | { type: "clear_composer_error" }
  | { type: "clear_agent_error" };

export const initialSessionState: SessionState = {
  status: "connecting",
  joined: false,
  myConnectionId: null,
  myNickname: null,
  events: [],
  participants: [],
  joinError: null,
  composerError: null,
  agentError: null,
  replayComplete: false,
  lastSeq: -1,
  typingByConnId: {},
  agentTasks: {},
  artifactContent: null,
  previousArtifactContent: null,
  artifactUpdatedAt: null,
  artifactSeq: null,
};

const COMPOSER_ERROR_REASONS = new Set(["empty_message", "message_too_long"]);
const AGENT_ERROR_REASONS = new Set(["agent_rate_limited", "agent_disabled"]);

function omitKey<T extends Record<string, unknown>>(obj: T, key: string): T {
  if (!(key in obj)) return obj;
  const { [key]: _removed, ...rest } = obj;
  void _removed;
  return rest as T;
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  if (action.type === "status") return { ...state, status: action.status };
  if (action.type === "join_attempt") return { ...state, joinError: null, myNickname: action.nickname };
  if (action.type === "clear_composer_error") return { ...state, composerError: null };
  if (action.type === "clear_agent_error") return { ...state, agentError: null };

  const e = action.event;
  switch (e.type) {
    case "joined":
      return {
        ...state,
        joined: true,
        joinError: null,
        myConnectionId: e.connection_id,
        participants: e.current_participants,
      };
    case "replay_complete":
      return { ...state, replayComplete: true };
    case "error":
      if (!state.joined) return { ...state, joinError: e.reason };
      if (COMPOSER_ERROR_REASONS.has(e.reason)) return { ...state, composerError: e.reason };
      if (AGENT_ERROR_REASONS.has(e.reason)) return { ...state, agentError: e.reason };
      return state;
    case "session_created":
    case "human_message":
      return { ...state, events: [...state.events, e], lastSeq: e.seq };
    case "participant_joined": {
      const exists = state.participants.some((p) => p.connection_id === e.connection_id);
      return {
        ...state,
        events: [...state.events, e],
        participants: exists
          ? state.participants
          : [...state.participants, { connection_id: e.connection_id, nickname: e.nickname }],
        lastSeq: e.seq,
      };
    }
    case "participant_left":
      return {
        ...state,
        events: [...state.events, e],
        participants: state.participants.filter((p) => p.connection_id !== e.connection_id),
        typingByConnId: omitKey(state.typingByConnId, e.connection_id),
        lastSeq: e.seq,
      };
    case "typing": {
      if (e.connection_id === state.myConnectionId) return state;
      if (e.started) {
        return { ...state, typingByConnId: { ...state.typingByConnId, [e.connection_id]: e.nickname } };
      }
      return { ...state, typingByConnId: omitKey(state.typingByConnId, e.connection_id) };
    }
    case "agent_task_queued":
      return {
        ...state,
        events: [...state.events, e],
        agentTasks: {
          ...state.agentTasks,
          [e.task_id]: {
            status: "queued",
            triggered_by_nickname: e.triggered_by_nickname,
            triggered_by_seq: e.triggered_by_seq,
            partial: "",
          },
        },
        lastSeq: e.seq,
      };
    case "agent_task_started": {
      const task = state.agentTasks[e.task_id];
      return {
        ...state,
        events: [...state.events, e],
        agentTasks: task
          ? { ...state.agentTasks, [e.task_id]: { ...task, status: "running" } }
          : state.agentTasks,
        lastSeq: e.seq,
      };
    }
    case "agent_chunk": {
      // Streaming deltas; only meaningful while the task is in-progress.
      const task = state.agentTasks[e.task_id];
      if (!task) return state;
      return {
        ...state,
        agentTasks: {
          ...state.agentTasks,
          [e.task_id]: { ...task, partial: task.partial + e.delta },
        },
      };
    }
    case "agent_message_complete": {
      // Multi-round (M3+): a round that issued tool_use is followed by tool
      // execution and another round, so the task is not yet complete. The
      // terminal round has no tool_use blocks (Claude's "I'm done" reply) —
      // only then do we omit the task. The streaming partial buffer also
      // resets so the next round's deltas don't append to this round's text.
      // Empty `content_blocks: []` and any block array without tool_use are
      // treated as terminal (legacy parity).
      const hasToolUse = e.content_blocks?.some((b) => b.type === "tool_use") ?? false;
      const task = state.agentTasks[e.task_id];
      const events = [...state.events, e];
      if (hasToolUse && task) {
        return {
          ...state,
          events,
          agentTasks: { ...state.agentTasks, [e.task_id]: { ...task, partial: "" } },
          lastSeq: e.seq,
        };
      }
      return {
        ...state,
        events,
        agentTasks: omitKey(state.agentTasks, e.task_id),
        lastSeq: e.seq,
      };
    }
    case "agent_task_failed":
    case "agent_task_cancelled":
      return {
        ...state,
        events: [...state.events, e],
        agentTasks: omitKey(state.agentTasks, e.task_id),
        lastSeq: e.seq,
      };
    case "agent_tool_result":
      // M3 server-side; M3.5 will render this. Persisting to state.events
      // keeps replay correct.
      // M3.5 trap: MessageList's auto-scroll fires on `events.length`, so
      // these will scroll the page even though MessageItem returns null.
      // Either render them (in which case the scroll is appropriate) or
      // derive auto-scroll from a renderable-event count.
      return { ...state, events: [...state.events, e], lastSeq: e.seq };
    case "artifact_updated":
      // Replay-idempotent: applying the same artifact_updated event N times
      // produces the same final state. So a fresh joiner who replays all
      // historical artifact_updated events ends up with the same
      // artifactContent / artifactUpdatedAt / artifactSeq as the host — no
      // snapshot mechanism needed for M3. The renderableEvents helper
      // excludes this event from auto-scroll (it renders to the artifact
      // panel, not the transcript).
      return {
        ...state,
        events: [...state.events, e],
        lastSeq: e.seq,
        // Capture the OLD content as previous before replacing — gives the
        // diff view exactly one step of history. This naturally collapses
        // to "previous = null on first edit, diff disabled."
        previousArtifactContent: state.artifactContent,
        artifactContent: e.content,
        artifactUpdatedAt: e.ts,
        artifactSeq: e.seq,
      };
    default:
      return state;
  }
}
