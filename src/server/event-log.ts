// Append-only JSONL event log.
//
// One file per session at <dataDir>/sessions/<sessionId>/events.jsonl.
// Each line is JSON.stringify(event) + "\n".
// Writes are fsync'd per event for durability (revisit if it bottlenecks — see test #5).
// Read path tolerates blank lines but throws on malformed JSON (no silent skip).

import { open, readFile, type FileHandle } from "node:fs/promises";
import type { PersistentEvent } from "../protocol/events.js";

export class EventLog {
  private fh?: FileHandle;
  private opened = false;

  constructor(public readonly path: string) {}

  async open(): Promise<void> {
    if (this.opened) throw new Error(`EventLog already open: ${this.path}`);
    // "a" creates the file if missing and opens for append.
    this.fh = await open(this.path, "a");
    this.opened = true;
  }

  async append(event: PersistentEvent): Promise<void> {
    if (!this.opened || !this.fh) {
      throw new Error(`EventLog not open: ${this.path}`);
    }
    const line = JSON.stringify(event) + "\n";
    await this.fh.appendFile(line);
    await this.fh.sync();
  }

  async readAll(): Promise<PersistentEvent[]> {
    let content: string;
    try {
      content = await readFile(this.path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const events: PersistentEvent[] = [];
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") continue;
      try {
        events.push(JSON.parse(line) as PersistentEvent);
      } catch (e) {
        throw new Error(
          `event-log corruption at ${this.path}:${i + 1}: ${(e as Error).message}`,
        );
      }
    }
    return events;
  }

  async close(): Promise<void> {
    if (this.fh) {
      await this.fh.close();
      this.fh = undefined;
    }
    this.opened = false;
  }
}
