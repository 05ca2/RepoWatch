import type { FastifyInstance, FastifyRequest } from 'fastify';
import { EventSchema } from '@repo-watch/shared';
import type { Registry } from '../registry';
import type { EventStore } from '../store/eventStore';
import { ApiError } from '../http/security';
import { WebhookSecretStore } from './webhookSecret';
import { mapCloudEvent, findRepoByCloudName, type CloudEventInput } from './mapping';
import { normalizeGithubWebhook, normalizeGitlabWebhook } from './normalize';
import { TokenStoreUnavailable } from '../secrets/tokenStore';
import { normalizeHeaderField, type WebhookDeliveryStore } from './webhookDeliveryStore';

export const WEBHOOK_BODY_LIMIT = 1024 * 1024;
export const WEBHOOK_GITHUB_URL = 'http://127.0.0.1:6500/api/webhooks/github';
export const WEBHOOK_GITLAB_URL = 'http://127.0.0.1:6500/api/webhooks/gitlab';
export const WEBHOOK_TUNNEL_HINT = '需要公网可达 URL：用 ngrok/cloudflared/nginx 等转发到 127.0.0.1:6500，且隧道只暴露 /api/webhooks/github 与 /api/webhooks/gitlab 两个路径。';

/** Phase 13 §3.2.3: exact summary strings per delivery outcome. */
const OUTCOME_SUMMARIES = {
  secret_unconfigured: 'Webhook 密钥未配置',
  invalid_signature: '签名或令牌校验失败',
  invalid_payload: '请求体不是有效 JSON',
  ignored: '未映射或 ping 事件',
  unmatched: '未匹配已注册仓库',
} as const;

function header(request: FastifyRequest, name: string): string {
  const value = request.headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : '';
}

/** §3.1 降级语义: an unusable token store on the hot path is "not
 * configured" (403), never a 500. */
function secretUnreachable(error: unknown): boolean {
  return error instanceof TokenStoreUnavailable;
}

export type WebhookDeliveryOutcomeAny =
  | 'accepted' | 'ignored' | 'unmatched'
  | 'invalid_signature' | 'invalid_payload' | 'secret_unconfigured';

export interface WebhookIngestResult {
  outcome: WebhookDeliveryOutcomeAny;
  repoId: string | null;
  eventId: string | null;
  summary: string | null;
}

/**
 * Webhook intake (Phase 7 §3.2–§3.5, Phase 13 delivery recording). Registered
 * inside an encapsulated Fastify plugin scope so the raw-buffer JSON parser and
 * body limit only apply to these two routes; every other route keeps the
 * default parsers (§3.5).
 *
 * Phase 13: `ingest` returns the delivery result so each request records
 * exactly one delivery summary. Recording is best-effort (the store swallows
 * all errors) and never changes the HTTP response code/body.
 */
export function registerWebhookRoutes(app: FastifyInstance, options: { store: EventStore; registry: Registry; secrets: WebhookSecretStore; deliveries?: WebhookDeliveryStore }): void {
  app.register(async function webhookScope(scope) {
    // Raw buffer first; JSON.parse only happens after signature verification
    // (§3.5). charset variants and the bare media type are both covered; note
    // Fastify resolves a plain 'application/json' header to the exact-string
    // parser, while 'application/json; charset=...' falls through to the
    // exact match of the media-type — both reach these handlers as a Buffer.
    scope.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT }, (_request, body, done) => done(null, body));

    const requireBody = (request: FastifyRequest): Buffer => {
      const raw = request.body;
      if (!Buffer.isBuffer(raw)) throw new ApiError(400, 'VALIDATION_FAILED', 'Content-Type must be application/json');
      return raw;
    };
    const parseJson = (raw: Buffer): Record<string, unknown> => {
      try {
        const parsed: unknown = JSON.parse(raw.toString('utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
        return parsed as Record<string, unknown>;
      } catch {
        throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid JSON body');
      }
    };

    /** Map to an event and fire-and-forget append (§3.7 fast-response).
     * Returns the delivery outcome so the caller can record one summary. */
    function ingest(input: CloudEventInput | null): WebhookIngestResult {
      if (!input) return { outcome: 'ignored', repoId: null, eventId: null, summary: null }; // ping / unmapped / unknown → 200, not stored
      const repository = findRepoByCloudName(options.registry.list(true), input.platform, input.repoFullName);
      if (!repository) return { outcome: 'unmatched', repoId: null, eventId: null, summary: null }; // unmatched repo → 200, not stored
      const mapped = mapCloudEvent(input, repository.id, new Date().toISOString());
      if (!mapped) return { outcome: 'ignored', repoId: null, eventId: null, summary: null };
      // Validate before responding so a malformed detail can never enter the
      // store silently; the append itself must not be awaited (§3.7).
      EventSchema.parse({ ...mapped.event, id: mapped.id, seq: 1 });
      options.store.append({ ...mapped.event, id: mapped.id }).catch(error => {
        // Persist failures are logged without payload or secret material.
        console.error(`repo-watch: webhook event persist failed (${error instanceof Error ? error.message : 'unknown error'})`);
      });
      return { outcome: 'accepted', repoId: repository.id, eventId: mapped.id, summary: mapped.event.action };
    }

    scope.post('/api/webhooks/github', async (request, reply) => {
      const receivedAt = new Date().toISOString();
      const deliveryId = header(request, 'x-github-delivery');
      const eventType = header(request, 'x-github-event');
      const recordDelivery = (outcome: WebhookIngestResult, statusCode: number): void => {
        const summary = outcome.outcome === 'accepted' ? outcome.summary : OUTCOME_SUMMARIES[outcome.outcome];
        try { options.deliveries?.record({ platform: 'github', deliveryId: normalizeHeaderField(deliveryId), eventType: normalizeHeaderField(eventType), outcome: outcome.outcome, statusCode, repoId: outcome.repoId, eventId: outcome.eventId, summary, receivedAt }); }
        catch { /* best-effort */ }
      };
      let configured: boolean;
      try { configured = await options.secrets.isConfigured(); }
      catch (error) {
        if (secretUnreachable(error)) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
        throw error;
      }
      if (!configured) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
      let raw: Buffer;
      try { raw = requireBody(request); }
      catch (error) {
        if (error instanceof ApiError && error.statusCode === 400) recordDelivery({ outcome: 'invalid_payload', repoId: null, eventId: null, summary: null }, 400);
        throw error;
      }
      let signatureValid: boolean;
      try { signatureValid = await options.secrets.verifyGithubSignature(raw, header(request, 'x-hub-signature-256')); }
      catch (error) {
        if (secretUnreachable(error)) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
        throw error;
      }
      if (!signatureValid) { recordDelivery({ outcome: 'invalid_signature', repoId: null, eventId: null, summary: null }, 401); throw new ApiError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Signature verification failed'); }
      let payload: Record<string, unknown>;
      try { payload = parseJson(raw); }
      catch (error) {
        if (error instanceof ApiError && error.statusCode === 400) recordDelivery({ outcome: 'invalid_payload', repoId: null, eventId: null, summary: null }, 400);
        throw error;
      }
      const result = ingest(normalizeGithubWebhook(eventType, payload));
      recordDelivery(result, 200);
      return reply.code(200).send({ ok: true });
    });

    scope.post('/api/webhooks/gitlab', async (request, reply) => {
      const receivedAt = new Date().toISOString();
      const deliveryId = header(request, 'x-gitlab-event-uuid');
      const headerEvent = header(request, 'x-gitlab-event');
      const recordDelivery = (outcome: WebhookIngestResult, statusCode: number): void => {
        const summary = outcome.outcome === 'accepted' ? outcome.summary : OUTCOME_SUMMARIES[outcome.outcome];
        try { options.deliveries?.record({ platform: 'gitlab', deliveryId: normalizeHeaderField(deliveryId), eventType: normalizeHeaderField(headerEvent), outcome: outcome.outcome, statusCode, repoId: outcome.repoId, eventId: outcome.eventId, summary, receivedAt }); }
        catch { /* best-effort */ }
      };
      // §3.2c: an unconfigured secret is 403, before token comparison.
      let configured: boolean;
      try { configured = await options.secrets.isConfigured(); }
      catch (error) {
        if (secretUnreachable(error)) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
        throw error;
      }
      if (!configured) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
      const token = header(request, 'x-gitlab-token');
      let tokenValid: boolean;
      try { tokenValid = Boolean(token) && await options.secrets.constantTimeEquals(token); }
      catch (error) {
        if (secretUnreachable(error)) { recordDelivery({ outcome: 'secret_unconfigured', repoId: null, eventId: null, summary: null }, 403); throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); }
        throw error;
      }
      if (!tokenValid) { recordDelivery({ outcome: 'invalid_signature', repoId: null, eventId: null, summary: null }, 401); throw new ApiError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Token verification failed'); }
      let raw: Buffer;
      try { raw = requireBody(request); }
      catch (error) {
        if (error instanceof ApiError && error.statusCode === 400) recordDelivery({ outcome: 'invalid_payload', repoId: null, eventId: null, summary: null }, 400);
        throw error;
      }
      let payload: Record<string, unknown>;
      try { payload = parseJson(raw); }
      catch (error) {
        if (error instanceof ApiError && error.statusCode === 400) recordDelivery({ outcome: 'invalid_payload', repoId: null, eventId: null, summary: null }, 400);
        throw error;
      }
      // Missing X-Gitlab-Event degrades to object_kind (§3.2b).
      const kind = headerEvent === 'Push Hook' ? 'push'
        : headerEvent === 'Merge Request Hook' ? 'merge_request'
        : headerEvent === 'Issue Hook' ? 'issue'
        : !headerEvent ? ['push', 'merge_request', 'issue'].find(candidate => payload.object_kind === candidate) ?? null
        : null;
      const result = ingest(kind ? normalizeGitlabWebhook(kind, payload) : null);
      recordDelivery(result, 200);
      return reply.code(200).send({ ok: true });
    });
  });
}

/** GET /api/webhook/config body — fixed shape, never echoes the secret (§3.6). */
export async function webhookConfigResponse(secrets: WebhookSecretStore): Promise<{ secretConfigured: boolean; githubUrl: string; gitlabUrl: string; tunnelHint: string }> {
  let secretConfigured: boolean;
  try { secretConfigured = await secrets.isConfigured(); }
  catch { secretConfigured = false; }
  return { secretConfigured, githubUrl: WEBHOOK_GITHUB_URL, gitlabUrl: WEBHOOK_GITLAB_URL, tunnelHint: WEBHOOK_TUNNEL_HINT };
}
