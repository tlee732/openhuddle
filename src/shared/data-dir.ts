import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { mkdir } from "node:fs/promises";

export function defaultDataDir(): string {
  return process.env.OPENHUDDLE_DATA_DIR ?? join(homedir(), ".openhuddle");
}

export function sessionEventLogPath(sessionId: string, dataDir: string = defaultDataDir()): string {
  return join(dataDir, "sessions", sessionId, "events.jsonl");
}

export async function ensureSessionDir(sessionId: string, dataDir: string = defaultDataDir()): Promise<string> {
  const path = sessionEventLogPath(sessionId, dataDir);
  await mkdir(dirname(path), { recursive: true });
  return path;
}
