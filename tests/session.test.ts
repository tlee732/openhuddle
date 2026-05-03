import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { EventLog } from "../src/server/event-log.ts";
import { Session, type Subscriber } from "../src/server/session.ts";
import type { Event } from "../src/protocol/events.ts";
import { tempDir } from "./helpers.ts";

interface Harness {
  session: Session;
  cleanup: () => Promise<void>;
}

async function makeSession(): Promise<Harness> {
  const dir = tempDir();
  const log = new EventLog(join(dir.path, "events.jsonl"));
  await log.open();
  const session = new Session({
    sessionId: "test-session",
    workspace: "/w",
    artifact: "/a/artifact.md",
    token: "test-token",
    log,
  });
  return {
    session,
    cleanup: async (): Promise<void> => {
      await log.close();
      dir.cleanup();
    },
  };
}

function recorder(): { sub: Subscriber; events: Event[] } {
  const events: Event[] = [];
  return {
    sub: { send: (e) => events.push(e) },
    events,
  };
}

test("session #6: nickname uniqueness enforced", async () => {
  const h = await makeSession();
  try {
    const r1 = recorder();
    h.session.addParticipant("c1", "alice", r1.sub);
    assert.equal(h.session.hasNickname("alice"), true);
    assert.equal(h.session.hasNickname("bob"), false);
  } finally {
    await h.cleanup();
  }
});

test("session #8: participant join/leave updates state", async () => {
  const h = await makeSession();
  try {
    const r1 = recorder();
    const r2 = recorder();
    h.session.addParticipant("c1", "alice", r1.sub);
    h.session.addParticipant("c2", "bob", r2.sub);
    assert.deepStrictEqual(
      h.session.snapshotParticipants().map((p) => p.nickname).sort(),
      ["alice", "bob"],
    );
    const removed = h.session.removeParticipant("c1");
    assert.equal(removed?.nickname, "alice");
    assert.equal(h.session.hasNickname("alice"), false);
    assert.deepStrictEqual(
      h.session.snapshotParticipants().map((p) => p.nickname),
      ["bob"],
    );
  } finally {
    await h.cleanup();
  }
});

test("session #9: broadcast reaches all open subscribers with identical payloads", async () => {
  const h = await makeSession();
  try {
    const r1 = recorder();
    const r2 = recorder();
    h.session.addParticipant("c1", "alice", r1.sub);
    h.session.addParticipant("c2", "bob", r2.sub);

    const appended = await h.session.appendAndBroadcast({
      type: "human_message",
      connection_id: "c1",
      nickname: "alice",
      content: "hi",
    });

    assert.equal(r1.events.length, 1);
    assert.equal(r2.events.length, 1);
    // Stronger: pin content/nickname/seq are identical across subscribers — catches
    // "broadcast wrong event to subscriber 2" and "seq leaked between subscribers" bugs.
    assert.deepStrictEqual(r1.events[0], r2.events[0], "all subscribers must see the same event");
    assert.deepStrictEqual(r1.events[0], appended, "broadcast payload must equal returned event");
    const ev = r1.events[0] as { type: string; seq: number; content: string; nickname: string };
    assert.equal(ev.type, "human_message");
    assert.equal(ev.seq, 0, "first append in this test harness — no session_created appended");
    assert.equal(ev.content, "hi");
    assert.equal(ev.nickname, "alice");
  } finally {
    await h.cleanup();
  }
});

test("session #10: broadcast tolerates throwing subscribers without error or auto-removal", async () => {
  const h = await makeSession();
  try {
    const r1 = recorder();
    const broken: Subscriber = { send: () => { throw new Error("connection closed"); } };
    h.session.addParticipant("c1", "alice", broken);
    h.session.addParticipant("c2", "bob", r1.sub);

    // must not throw despite the broken subscriber
    await h.session.appendAndBroadcast({
      type: "human_message",
      connection_id: "c2",
      nickname: "bob",
      content: "hi",
    });

    assert.equal(r1.events.length, 1, "healthy subscriber still gets the event");
    // Pin the tolerate contract: a throwing subscriber is NOT auto-removed.
    // Cleanup is the WS close handler's job; auto-removing here would mask connection
    // state bugs (see ws.ts close handler for the right place to remove).
    assert.equal(h.session.hasNickname("alice"), true, "broken subscriber's participant must remain");
    assert.equal(
      h.session.snapshotParticipants().length,
      2,
      "both participants still present after throw",
    );
  } finally {
    await h.cleanup();
  }
});

test("session: events have monotonic seq starting at 0", async () => {
  const h = await makeSession();
  try {
    const e0 = await h.session.appendAndBroadcast({
      type: "human_message", connection_id: "c1", nickname: "a", content: "1",
    });
    const e1 = await h.session.appendAndBroadcast({
      type: "human_message", connection_id: "c1", nickname: "a", content: "2",
    });
    assert.equal(e0.seq, 0);
    assert.equal(e1.seq, 1);
    assert.equal(h.session.headSeq(), 1);
  } finally {
    await h.cleanup();
  }
});

test("session (M3 D): getArtifactContent starts null and tracks the latest artifact_updated", async () => {
  const h = await makeSession();
  try {
    assert.equal(h.session.getArtifactContent(), null);
    await h.session.appendAndBroadcast({ type: "artifact_updated", content: "first" });
    assert.equal(h.session.getArtifactContent(), "first");
    await h.session.appendAndBroadcast({ type: "artifact_updated", content: "second" });
    assert.equal(h.session.getArtifactContent(), "second");
    // Other event types do not touch the field.
    await h.session.appendAndBroadcast({
      type: "human_message", connection_id: "c1", nickname: "a", content: "noise",
    });
    assert.equal(h.session.getArtifactContent(), "second");
  } finally {
    await h.cleanup();
  }
});

test("session (M3 D): subscriber.send sees the post-event artifactContent (snapshot before broadcast)", async () => {
  // The reducer order matters: artifact_updated must update Session state
  // BEFORE notifying subscribers, so a subscriber can read getArtifactContent()
  // synchronously and see the new value (not the previous one).
  const h = await makeSession();
  try {
    const seen: (string | null)[] = [];
    h.session.addParticipant("c-snap", "snap", {
      send: () => {
        seen.push(h.session.getArtifactContent());
      },
    });
    await h.session.appendAndBroadcast({ type: "artifact_updated", content: "snapshot-test" });
    assert.deepStrictEqual(seen, ["snapshot-test"]);
  } finally {
    await h.cleanup();
  }
});

test("session: eventsFrom returns events with seq >= fromSeq", async () => {
  const h = await makeSession();
  try {
    for (let i = 0; i < 3; i++) {
      await h.session.appendAndBroadcast({
        type: "human_message", connection_id: "c1", nickname: "a", content: `${i}`,
      });
    }
    assert.equal(h.session.eventsFrom(0).length, 3);
    assert.equal(h.session.eventsFrom(1).length, 2);
    assert.equal(h.session.eventsFrom(3).length, 0);
  } finally {
    await h.cleanup();
  }
});
