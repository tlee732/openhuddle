// Event types persisted in the JSONL log and broadcast to clients.
// The discriminated union below will grow as milestones land.

export interface EventBase {
  seq: number;
  ts: number;
}

export type Event = EventBase & { type: "session_created"; session_id: string };
// M1+ will extend with: participant_joined, human_message, typing, agent_*, artifact_updated, compact_complete, etc.
