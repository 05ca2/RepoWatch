import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { WEBHOOK_SECRET_ACCOUNT, TokenStore } from '../secrets/tokenStore';

/**
 * One shared secret for both platforms (Phase 7 §3.6), now held by the
 * TokenStore (keychain / 0600 file fallback, Phase 9 §3.1) instead of
 * config.json. Never logged or echoed back — the single exception is the
 * rotate response, by contract.
 */
export class WebhookSecretStore {
  constructor(private readonly tokens: TokenStore) {}

  get(): Promise<string | null> {
    return this.tokens.get(WEBHOOK_SECRET_ACCOUNT);
  }

  async isConfigured(): Promise<boolean> {
    return (await this.get()) !== null;
  }

  /** Returns the generated secret once; later reads never expose it. */
  async rotate(): Promise<string> {
    const secret = randomBytes(32).toString('hex');
    await this.tokens.set(WEBHOOK_SECRET_ACCOUNT, secret);
    return secret;
  }

  /** secret === null means "not configured" → callers respond 403. */
  async constantTimeEquals(candidate: string): Promise<boolean> {
    const secret = await this.get();
    if (secret === null) return false;
    const expected = Buffer.from(secret, 'utf8');
    const provided = Buffer.from(candidate, 'utf8');
    if (expected.length !== provided.length) return false;
    return timingSafeEqual(expected, provided);
  }

  async verifyGithubSignature(rawBody: Buffer, header: string | undefined): Promise<boolean> {
    if (!header || !header.startsWith('sha256=')) return false;
    const secret = await this.get();
    if (secret === null) return false;
    const provided = header.slice('sha256='.length);
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  }
}
