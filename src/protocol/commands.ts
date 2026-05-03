// Wire protocol — commands from clients to server.

export type JoinCommand = { cmd: "join"; nickname: string; last_seq?: number };
export type SendMessageCommand = { cmd: "send_message"; content: string };
export type TypingCommand = { cmd: "typing"; started: boolean };
export type CancelAgentTaskCommand = { cmd: "cancel_agent_task"; task_id: string };

export type Command =
  | JoinCommand
  | SendMessageCommand
  | TypingCommand
  | CancelAgentTaskCommand;

export const RESERVED_NICKNAMES: ReadonlySet<string> = new Set([
  "claude",
  "system",
  "host",
  "openhuddle",
  "agent",
]);

export const NICKNAME_MIN_LEN = 1;
export const NICKNAME_MAX_LEN = 32;

export function isValidNickname(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const trimmed = s.trim();
  if (trimmed.length < NICKNAME_MIN_LEN || trimmed.length > NICKNAME_MAX_LEN) return false;
  if (RESERVED_NICKNAMES.has(trimmed.toLowerCase())) return false;
  return true;
}
