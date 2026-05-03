// Wire protocol — events from server to clients.
//
// Three flavors:
//   - Persistent: written to the JSONL log, broadcast to all clients, get a monotonic seq.
//   - Ephemeral:  broadcast only, not persisted (e.g., typing indicators).
//   - Direct:     sent only to the originating client (handshake replies, errors).
//
// Persistent events also carry a `ts` (server time, ms epoch).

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

export type PersistentEvent =
  | SessionCreated
  | ParticipantJoined
  | ParticipantLeft
  | HumanMessage;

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

export type EphemeralEvent = Typing;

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
