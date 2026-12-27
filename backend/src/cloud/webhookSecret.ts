import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { readJson, writeJsonAtomic } from '../config';

const WebhookConfigSchema = z.object({ webhookSecret: z.string().min(1).optional() });
export interface StoredWebhookConfig { webhookSecret?: string }

/**
 * One shared secret for both platforms (Phase 7 §3.6). Stored in config.json
 * with 0600 permissions via the atomic writer; never logged or echoed back
 * (the single exception is the rotate response, by contract).
 */
export class WebhookSecretStore {
  constructor(private readonly configFile: string) {}
  private read(): StoredWebhookConfig {
    return WebhookConfigSchema.parse(readJson<StoredWebhookConfig>(this.configFile, {}));
  }
  private write(config: StoredWebhookConfig): void {
    // Preserve sibling keys (repositories, credentials) written by other stores.
    const existing = readJson<Record<string, unknown>>(this.configFile, {});
    writeJsonAtomic(this.configFile, { ...existing, ...config });
  }
  get(): string | null { return this.read().webhookSecret ?? null; }
  isConfigured(): boolean { return this.get() !== null; }

  /** Returns the generated secret once; later reads never expose it. */
  rotate(): string {
    const secret = randomBytes(32).toString('hex');
    this.write({ webhookSecret: secret });
    return secret;
  }

  constantTimeEquals(candidate: string): boolean {
    const secret = this.get();
    if (secret === null) return false;
    const expected = Buffer.from(secret, 'utf8');
    const provided = Buffer.from(candidate, 'utf8');
    if (expected.length !== provided.length) return false;
    return timingSafeEqual(expected, provided);
  }

  verifyGithubSignature(rawBody: Buffer, header: string | undefined): boolean {
    if (!header || !header.startsWith('sha256=')) return false;
    const provided = header.slice('sha256='.length);
    const expected = createHmac('sha256', this.get() ?? '').update(rawBody).digest('hex');
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  }
}
