import { randomUUID } from 'node:crypto';
import type { WebhookDelivery, WebhookDeliveryList, WebhookDeliveryOutcome, WebhookDeliveryPlatform } from '@repo-watch/shared';
import type { AppDatabase } from '../store/db';

/** Retention: keep only the newest 200 deliveries (spec §3.2.3). */
const RETENTION_LIMIT = 200;
const SUMMARY_LIMIT = 100;

interface DeliveryRow {
  id: string; platform: string; delivery_id: string | null; event_type: string | null;
  outcome: string; status_code: number; repo_id: string | null; event_id: string | null;
  summary: string | null; received_at: string;
}

function toDelivery(row: DeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    platform: row.platform as WebhookDeliveryPlatform,
    deliveryId: row.delivery_id,
    eventType: row.event_type,
    outcome: row.outcome as WebhookDeliveryOutcome,
    statusCode: row.status_code,
    repoId: row.repo_id,
    eventId: row.event_id,
    summary: row.summary,
    receivedAt: row.received_at,
  };
}

/**
 * Phase 13 §3.2.3: persistence for webhook delivery result summaries.
 * Stores ONLY the fields from the contract table — never request bodies,
 * headers, signatures, secrets or tunnel hosts. All failures are swallowed so
 * recording can never break a webhook response.
 */
export class WebhookDeliveryStore {
  constructor(private readonly database: AppDatabase) {}

  /** Insert one delivery summary, then prune to the newest 200 rows. */
  record(input: Omit<WebhookDelivery, 'id' | 'receivedAt'> & { receivedAt?: string }): void {
    try {
      const receivedAt = input.receivedAt ?? new Date().toISOString();
      this.database.db.prepare(`INSERT INTO webhook_deliveries
        (id,platform,delivery_id,event_type,outcome,status_code,repo_id,event_id,summary,received_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(
          randomUUID(), input.platform, input.deliveryId, input.eventType, input.outcome,
          input.statusCode, input.repoId, input.eventId, input.summary, receivedAt,
        );
      this.prune();
    } catch { /* recording must never break the webhook response */ }
  }

  /** Keep only the newest 200 rows by received_at DESC, rowid DESC. */
  private prune(): void {
    try {
      this.database.db.prepare(`DELETE FROM webhook_deliveries WHERE id NOT IN (
        SELECT id FROM webhook_deliveries ORDER BY received_at DESC, rowid DESC LIMIT ?
      )`).run(RETENTION_LIMIT);
    } catch { /* pruning is best-effort */ }
  }

  /** Filtered, newest-first listing; total ignores the limit. */
  list(query: { limit: number; platform?: WebhookDeliveryPlatform; outcome?: WebhookDeliveryOutcome }): WebhookDeliveryList {
    try {
      const conditions: string[] = [];
      const params: Record<string, unknown> = { limit: query.limit };
      if (query.platform) { conditions.push('platform = @platform'); params.platform = query.platform; }
      if (query.outcome) { conditions.push('outcome = @outcome'); params.outcome = query.outcome; }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = this.database.db.prepare(
        `SELECT * FROM webhook_deliveries ${where} ORDER BY received_at DESC, rowid DESC LIMIT @limit`,
      ).all(params) as DeliveryRow[];
      const totalRow = this.database.db.prepare(
        `SELECT count(*) AS n FROM webhook_deliveries ${where}`,
      ).get(params) as { n: number };
      return { items: rows.map(toDelivery), total: totalRow.n };
    } catch {
      return { items: [], total: 0 };
    }
  }

  /** Delete every delivery record (events/tasks/secrets/config untouched). */
  clear(): void {
    try { this.database.db.prepare('DELETE FROM webhook_deliveries').run(); }
    catch { /* clearing is best-effort */ }
  }
}

/** Trim a header value to the 100-char field cap; blank → null (spec §3.2.3). */
export function normalizeHeaderField(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, SUMMARY_LIMIT);
}
