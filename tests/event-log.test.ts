import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync, chmodSync } from "node:fs";
import { EventLog } from "../src/server/event-log.ts";
import type { HumanMessage, SessionCreated } from "../src/protocol/events.ts";
import { tempDir } from "./helpers.ts";

test("event-log #1: append+readAll round-trips identical events", async () => {
  const dir = tempDir();
  try {
    const log = new EventLog(join(dir.path, "events.jsonl"));
    await log.open();
    const a: SessionCreated = { seq: 0, ts: 1, type: "session_created", session_id: "s", workspace: "/w", artifact: "/a" };
    const b: HumanMessage = { seq: 1, ts: 2, type: "human_message", connection_id: "c1", nickname: "alice", content: "hi" };
    await log.append(a);
    await log.append(b);
    await log.close();

    const reader = new EventLog(join(dir.path, "events.jsonl"));
    const events = await reader.readAll();
    assert.deepStrictEqual(events, [a, b]);
  } finally {
    dir.cleanup();
  }
});

test("event-log #2: monotonic seq preserved across reads", async () => {
  const dir = tempDir();
  try {
    const log = new EventLog(join(dir.path, "events.jsonl"));
    await log.open();
    for (let i = 0; i < 10; i++) {
      await log.append({
        seq: i,
        ts: i,
        type: "human_message",
        connection_id: "c1",
        nickname: "alice",
        content: `msg ${i}`,
      });
    }
    await log.close();

    const events = await new EventLog(join(dir.path, "events.jsonl")).readAll();
    const seqs = events.map((e) => e.seq);
    assert.deepStrictEqual(seqs, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  } finally {
    dir.cleanup();
  }
});

test("event-log #3: malformed line surfaces error (no silent skip)", async () => {
  const dir = tempDir();
  try {
    const file = join(dir.path, "events.jsonl");
    writeFileSync(file, '{"seq":0,"ts":0,"type":"session_created","session_id":"s","workspace":"/w","artifact":"/a"}\nthis is not json\n');
    const log = new EventLog(file);
    await assert.rejects(() => log.readAll(), /corruption/);
  } finally {
    dir.cleanup();
  }
});

test("event-log #4: concurrent appends preserve every event without byte-interleave", async () => {
  const dir = tempDir();
  try {
    const log = new EventLog(join(dir.path, "events.jsonl"));
    await log.open();
    const N = 50;
    const events: HumanMessage[] = Array.from({ length: N }, (_, i) => ({
      seq: i,
      ts: i,
      type: "human_message",
      connection_id: "c1",
      nickname: "alice",
      content: `msg-${i}`,
    }));
    await Promise.all(events.map((e) => log.append(e)));
    await log.close();

    // Stronger: assert raw on-disk parseability before sorting. Byte-interleave of
    // two concurrent appendFile calls would produce malformed JSON lines that
    // readAll would throw on, so this catches that failure mode directly.
    const read = await new EventLog(join(dir.path, "events.jsonl")).readAll();
    assert.equal(read.length, N, "every event should appear exactly once on disk");
    // Each seq covered, content matches its seq (catches "wrong event written for this seq")
    const bySeq = new Map(read.map((e) => [e.seq, e] as const));
    for (let i = 0; i < N; i++) {
      const ev = bySeq.get(i);
      assert.ok(ev, `seq ${i} missing on disk`);
      assert.equal(ev.type, "human_message");
      if (ev.type === "human_message") {
        assert.equal(ev.content, `msg-${i}`, `seq ${i} on disk has wrong content`);
      }
    }
  } finally {
    dir.cleanup();
  }
});

test("event-log #5: write failure (read-only directory) propagates", async () => {
  const dir = tempDir();
  try {
    chmodSync(dir.path, 0o500); // r-x only — cannot create new files
    const log = new EventLog(join(dir.path, "events.jsonl"));
    await assert.rejects(() => log.open(), /EACCES|EROFS|EPERM/);
  } finally {
    chmodSync(dir.path, 0o700);
    dir.cleanup();
  }
});

test("event-log: readAll on missing file returns empty array", async () => {
  const dir = tempDir();
  try {
    const log = new EventLog(join(dir.path, "nope.jsonl"));
    const events = await log.readAll();
    assert.deepStrictEqual(events, []);
  } finally {
    dir.cleanup();
  }
});
