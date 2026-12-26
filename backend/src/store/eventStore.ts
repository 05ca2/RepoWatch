import { randomUUID } from 'node:crypto';
import { EventFilterSchema, EventSchema, type Event, type EventFilter, type NewEvent, type Page } from '@repo-watch/shared';
import { AppDatabase } from './db';
import { JsonlArchive } from './jsonl';

export class EventStore {
  readonly archive: JsonlArchive;
  private seq = 0;
  private readonly eventsById = new Map<string, Event>();
  private queue: Promise<void> = Promise.resolve();
  private listeners = new Set<(event: Event) => void>();

  constructor(readonly database: AppDatabase, jsonlPath: string) {
    this.archive = new JsonlArchive(jsonlPath);
    const archived = this.archive.readAll();
    this.seq = archived.reduce((max, event) => Math.max(max, event.seq), 0);
    for (const event of archived) this.eventsById.set(event.id, event);
    const repair = this.database.db.transaction(() => {
      // JSONL is authoritative at startup too: stale rows outside the archive
      // must not survive a truncated/replaced archive, while missing rows repair.
      this.database.db.prepare('DELETE FROM events').run();
      for (const event of archived) {
        if (event.seq > this.seq) throw new Error('Invalid archive sequence');
        this.database.insert(event);
      }
    });
    repair();
  }

  /** All calls are serialized: one writer owns seq assignment and both writes. */
  append(input: NewEvent): Promise<Event> {
    const operation = this.queue.then(async () => {
      // Poller retries use deterministic ids. This also covers the window where
      // JSONL succeeded but the SQLite insert failed in this same process.
      if (input.id) {
        const existing = this.eventsById.get(input.id);
        if (existing) {
          // Same-process retry after a SQLite failure repairs the index now,
          // without waiting for a daemon restart.
          this.database.insert(existing);
          return existing;
        }
      }
      const event = EventSchema.parse({
        ...input,
        id: input.id ?? randomUUID(),
        seq: this.seq + 1,
        timestamp: input.timestamp ?? new Date().toISOString(),
      });
      // An fsynced archive append precedes the SQLite write. Recovery can repair
      // a missing database row, but never the other way around.
      this.archive.append(event);
      // Advance immediately after durable JSONL: a failed SQLite write must not
      // permit a subsequent append to reuse this sequence number.
      this.seq = event.seq;
      this.eventsById.set(event.id, event);
      this.database.insert(event);
      for (const listener of this.listeners) listener(event);
      return event;
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  query(filter: EventFilter): Page<Event> { return this.database.query(EventFilterSchema.parse(filter)); }
  lastSeq(): number { return this.seq; }
  onEvent(listener: (event: Event) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async flush(): Promise<void> { await this.queue; }

  /** Rebuild the entire index from JSONL. Existing ids remain untouched. */
  rebuild(): void {
    const events = this.archive.readAll();
    const transaction = this.database.db.transaction(() => {
      // Rebuild means JSONL replaces the index, not merely a union with stale DB rows.
      this.database.db.prepare('DELETE FROM events').run();
      for (const event of events) this.database.insert(event);
    });
    transaction();
    this.seq = events.reduce((max, event) => Math.max(max, event.seq), 0);
    this.eventsById.clear();
    for (const event of events) this.eventsById.set(event.id, event);
  }

  close(): void { this.database.close(); }
}
