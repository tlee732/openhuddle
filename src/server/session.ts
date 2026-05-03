// In-memory session state. Owns the seq counter, participant map, broadcast set,
// and persists every persistent event to the EventLog.
//
// Concurrency note: seq assignment + push-to-events + broadcast are synchronous
// within appendAndBroadcast (no `await` between them), so the seq order matches
// the broadcast order even when multiple appends are in flight. The fsync awaits
// after broadcast — losing a fsync after broadcast means a transient on-disk
// inconsistency that's resolved on the next successful write. Acceptable for MVP;
// revisit when M6 (resume) lands.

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
    const seq = this.nextSeq++;
    const ts = Date.now();
    const event = { ...body, seq, ts } as PersistentEvent;
    this.events.push(event);
    this.broadcast(event);
    await this.log.append(event);
    return event;
  }

  broadcastEphemeral(event: EphemeralEvent): void {
    this.broadcast(event);
  }

  private broadcast(event: Event): void {
    for (const sub of this.subscribers) {
      try {
        sub.send(event);
      } catch {
        // Closed/broken subscribers are tolerated; cleanup occurs on the WS close handler.
      }
    }
  }

  eventsFrom(fromSeq: number): PersistentEvent[] {
    if (fromSeq <= 0) return this.events.slice();
    return this.events.filter((e) => e.seq >= fromSeq);
  }

  headSeq(): number {
    return this.nextSeq - 1;
  }
}
