// Re-exports of the server's wire protocol so the client uses the same types.
// Single source of truth: ../../src/protocol/. Vite resolves the cross-tree
// relative TS import at build/dev time.

export type {
  Event,
  PersistentEvent,
  EphemeralEvent,
  DirectEvent,
  Participant,
  SessionCreated,
  ParticipantJoined,
  ParticipantLeft,
  HumanMessage,
  AgentToolResult,
  ArtifactUpdated,
  ContentBlock,
  ContentBlockText,
  ContentBlockToolUse,
  ContentBlockToolResult,
  Typing,
  Joined,
  ReplayComplete,
  ErrorEvent,
} from "../../src/protocol/events.js";

export type {
  Command,
  JoinCommand,
  SendMessageCommand,
  TypingCommand,
} from "../../src/protocol/commands.js";
