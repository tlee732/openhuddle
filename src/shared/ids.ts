import { randomBytes } from "node:crypto";

export function newSessionId(): string {
  return randomBytes(16).toString("hex");
}

export function newConnectionId(): string {
  return randomBytes(8).toString("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function newAgentTaskId(): string {
  return randomBytes(8).toString("hex");
}
