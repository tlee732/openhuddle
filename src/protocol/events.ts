// Wire protocol — events from server to clients.
//
// Three flavors:
//   - Persistent: written to the JSONL log, broadcast to all clients, get a monotonic seq.
//   - Ephemeral:  broadcast only, not persisted (typing indicators, agent streaming chunks).
//   - Direct:     sent only to the originating client (handshake replies, errors).

export interface Participant {
  connection_id: string;
  nickname: string;
}

export interface PersistentEventBase {
  seq: number;
  ts: number;
}

export type SessionCreated = PersistentEventBase & {
  type: "session_created";
  session_id: string;
  workspace: string;
  artifact: string;
};

export type ParticipantJoined = PersistentEventBase & {
  type: "participant_joined";
  connection_id: string;
  nickname: string;
};

export type ParticipantLeft = PersistentEventBase & {
  type: "participant_left";
  connection_id: string;
  nickname: string;
};

export type HumanMessage = PersistentEventBase & {
  type: "human_message";
  connection_id: string;
  nickname: string;
  content: string;
};

export type AgentTaskQueued = PersistentEventBase & {
  type: "agent_task_queued";
  task_id: string;
  kind: "response";
  triggered_by_seq: number;
  triggered_by_nickname: string;
};

export type AgentTaskStarted = PersistentEventBase & {
  type: "agent_task_started";
  task_id: string;
};

// Content blocks mirror the Anthropic SDK's structured message shape so a
// transcript with tool calls round-trips correctly into the next API request.
// `content` (text-only flatten) is kept alongside `content_blocks` so old logs
// without the structured form still load and so UIs can render text quickly.
export type ContentBlockText = { type: "text"; text: string };
export type ContentBlockToolUse = {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
};
export type ContentBlockToolResult = {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
};
export type ContentBlock = ContentBlockText | ContentBlockToolUse | ContentBlockToolResult;

export type AgentMessageComplete = PersistentEventBase & {
  type: "agent_message_complete";
  task_id: string;
  content: string;
  content_blocks?: ContentBlock[];
};

export type AgentToolResult = PersistentEventBase & {
  type: "agent_tool_result";
  task_id: string;
  tool_use_id: string;
  tool_name: string;
  is_error: boolean;
  content: string;
};

export type ArtifactUpdated = PersistentEventBase & {
  type: "artifact_updated";
  content: string;
};

export type AgentTaskFailed = PersistentEventBase & {
  type: "agent_task_failed";
  task_id: string;
  error: string;
};

export type AgentTaskCancelled = PersistentEventBase & {
  type: "agent_task_cancelled";
  task_id: string;
  cancelled_by_nickname: string;
  partial_content?: string;
};

export type PersistentEvent =
  | SessionCreated
  | ParticipantJoined
  | ParticipantLeft
  | HumanMessage
  | AgentTaskQueued
  | AgentTaskStarted
  | AgentMessageComplete
  | AgentToolResult
  | ArtifactUpdated
  | AgentTaskFailed
  | AgentTaskCancelled;

// Distributive Omit so seq/ts can be stripped per-variant.
// Plain Omit<PersistentEvent, "seq"|"ts"> collapses keyof to common keys only and loses variant-specific fields.
export type PersistentEventBody = PersistentEvent extends infer E
  ? E extends PersistentEvent
    ? Omit<E, "seq" | "ts">
    : never
  : never;

export type Typing = {
  type: "typing";
  ts: number;
  connection_id: string;
  nickname: string;
  started: boolean;
};

// Streaming agent chunks are ephemeral — replay reconstructs the message from
// agent_message_complete. Logging per-token would 100x the log size.
export type AgentChunk = {
  type: "agent_chunk";
  ts: number;
  task_id: string;
  delta: string;
};

export type EphemeralEvent = Typing | AgentChunk;

export type Joined = {
  type: "joined";
  connection_id: string;
  current_participants: Participant[];
};

export type ReplayComplete = {
  type: "replay_complete";
  head_seq: number;
};

export type ErrorEvent = {
  type: "error";
  reason: string;
};

export type DirectEvent = Joined | ReplayComplete | ErrorEvent;

export type Event = PersistentEvent | EphemeralEvent | DirectEvent;
