import type { FastifyReply } from 'fastify';
import type { EventStore } from '../store/eventStore';

export function sseHub(store: EventStore) {
  const clients = new Map<FastifyReply, number>();
  function write(reply: FastifyReply, event: { seq: number }): void {
    const previous = clients.get(reply) ?? 0;
    if (event.seq <= previous) return;
    reply.raw.write(`id: ${event.seq}\nevent: repo-event\ndata: ${JSON.stringify(event)}\n\n`);
    clients.set(reply, event.seq);
  }
  const unsubscribe = store.onEvent(event => { for (const reply of clients.keys()) write(reply, event); });
  return {
    async connect(reply: FastifyReply, lastHeader: string | undefined): Promise<void> {
      reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      reply.raw.write(': connected\n\n');
      const lastId = lastHeader && /^\d+$/.test(lastHeader) ? Number(lastHeader) : store.lastSeq();
      clients.set(reply, lastId);
      const events = store.database.db.prepare('SELECT event FROM events WHERE seq > ? ORDER BY seq ASC').all(lastId) as { event: string }[];
      for (const row of events) write(reply, JSON.parse(row.event));
      reply.raw.on('close', () => clients.delete(reply));
    },
    heartbeat(): void { for (const reply of clients.keys()) reply.raw.write(': ping\n\n'); },
    close(): void { unsubscribe(); for (const reply of clients.keys()) reply.raw.end(); clients.clear(); },
  };
}
