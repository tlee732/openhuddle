// In-memory session state. Owns the seq counter, participant map, broadcast set,
// and persists every persistent event to the EventLog.
//
// Durability ordering: appendAndBroadcast serializes writes through `writeQueue`
// and awaits `log.append` (fsync) BEFORE pushing to in-memory `events` and
// broadcasting. A failed fsync therefore never reaches subscribers and never
// claims a seq — `nextSeq` is only advanced after a successful write. This is
// stricter than chat strictly needs but matches the testing-standards "fail
// loudly" rule and prevents lost-seq corruption on crash + resume (M6).

import type { EventLog } from "./event-log.js";
import type {
  EphemeralEvent,
  Event,
  Participant,
  PersistentEvent,
  PersistentEventBody,
} from "../protocol/events.js";

export interface Subscriber {
  send(event: Event): void;
}

interface ParticipantInternal extends Participant {
  subscriber: Subscriber;
}

export interface SessionOptions {
  sessionId: string;
  workspace: string;
  artifact: string;
  token: string;
  log: EventLog;
}

export class Session {
  readonly sessionId: string;
  readonly workspace: string;
  readonly artifact: string;
  readonly token: string;

  private nextSeq = 0;
  private events: PersistentEvent[] = [];
  private participants = new Map<string, ParticipantInternal>();
  private subscribers = new Set<Subscriber>();
  private log: EventLog;
  private writeQueue: Promise<unknown> = Promise.resolve();
  // Latest artifact content known server-side. null until the first Edit/Write
  // succeeds. Tracked here so future compaction (M5) and resume (M6) can use
  // it as the snapshot to drop replayed artifact_updated events without losing
  // current state. Phase D doesn't have any consumers yet — replay correctness
  // for M3 comes from broadcasting the artifact_updated events themselves.
  private artifactContent: string | null = null;

  constructor(opts: SessionOptions) {
    this.sessionId = opts.sessionId;
    this.workspace = opts.workspace;
    this.artifact = opts.artifact;
    this.token = opts.token;
    this.log = opts.log;
  }

  // === bootstrap ===

  async appendSessionCreated(): Promise<PersistentEvent> {
    return this.appendAndBroadcast({
      type: "session_created",
      session_id: this.sessionId,
      workspace: this.workspace,
      artifact: this.artifact,
    });
  }

  // === participants ===

  hasNickname(nickname: string): boolean {
    for (const p of this.participants.values()) {
      if (p.nickname === nickname) return true;
    }
    return false;
  }

  addParticipant(connection_id: string, nickname: string, subscriber: Subscriber): void {
    if (this.participants.has(connection_id)) {
      throw new Error(`participant already added: ${connection_id}`);
    }
    this.participants.set(connection_id, { connection_id, nickname, subscriber });
    this.subscribers.add(subscriber);
  }

  removeParticipant(connection_id: string): Participant | undefined {
    const p = this.participants.get(connection_id);
    if (!p) return undefined;
    this.participants.delete(connection_id);
    this.subscribers.delete(p.subscriber);
    return { connection_id: p.connection_id, nickname: p.nickname };
  }

  snapshotParticipants(): Participant[] {
    return Array.from(this.participants.values()).map((p) => ({
      connection_id: p.connection_id,
      nickname: p.nickname,
    }));
  }

  // === events ===

  async appendAndBroadcast(body: PersistentEventBody): Promise<PersistentEvent> {
    const task = this.writeQueue.then(async () => {
      const seq = this.nextSeq;
      const ts = Date.now();
      const event = { ...body, seq, ts } as PersistentEvent;
      await this.log.append(event); // durability barrier — propagates errors
      this.nextSeq++;                // only advance after successful fsync
      this.events.push(event);
      // Update derived snapshots BEFORE broadcasting so any subscriber that
      // reads back via getArtifactContent() inside its send() callback sees
      // the post-event state.
      if (event.type === "artifact_updated") {
        this.artifactContent = event.content;
      }
      this.broadcast(event);
      return event;
    });
    // Don't poison the queue on a single failure — give the next call a chance.
    this.writeQueue = task.catch(() => {});
    return task;
  }

  // Latest artifact content, or null if no Edit/Write has succeeded yet.
  // M5/M6 will read this when building post-compaction snapshots.
  getArtifactContent(): string | null {
    return this.artifactContent;
  }

  broadcastEphemeral(event: EphemeralEvent): void {
    this.broadcast(event);
  }

  // Await all in-flight writes. Required at shutdown so the EventLog isn't
  // closed while a participant_left (or any pending) write is still queued.
  async drain(): Promise<void> {
    await this.writeQueue;
  }

  private broadcast(event: Event): void {
    for (const sub of this.subscribers) {
      try {
        sub.send(event);
      } catch (e) {
        // Closed connections are expected (cleanup happens on the WS close handler);
        // anything else is a real bug worth surfacing instead of silently swallowing.
        console.warn("openhuddle: subscriber.send threw:", e);
      }
    }
  }

  eventsFrom(fromSeq: number): PersistentEvent[] {
    if (fromSeq <= 0) return this.events.slice();
    return this.events.filter((e) => e.seq >= fromSeq);
  }

  headSeq(): number {
    // Clamp to 0 so consumers never see -1 on a fresh session — the wire field
    // is "the highest seq the client should expect"; -1 leaks into off-by-one logic.
    return Math.max(this.nextSeq - 1, 0);
  }
}
