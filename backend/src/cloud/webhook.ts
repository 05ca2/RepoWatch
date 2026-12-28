import type { FastifyInstance, FastifyRequest } from 'fastify';
import { EventSchema } from '@repo-watch/shared';
import type { Registry } from '../registry';
import type { EventStore } from '../store/eventStore';
import { ApiError } from '../http/security';
import { WebhookSecretStore } from './webhookSecret';
import { mapCloudEvent, findRepoByCloudName, type CloudEventInput } from './mapping';
import { normalizeGithubWebhook, normalizeGitlabWebhook } from './normalize';
import { TokenStoreUnavailable } from '../secrets/tokenStore';

export const WEBHOOK_BODY_LIMIT = 1024 * 1024;
export const WEBHOOK_GITHUB_URL = 'http://127.0.0.1:6500/api/webhooks/github';
export const WEBHOOK_GITLAB_URL = 'http://127.0.0.1:6500/api/webhooks/gitlab';
export const WEBHOOK_TUNNEL_HINT = '需要公网可达 URL：用 ngrok/cloudflared/nginx 等转发到 127.0.0.1:6500，且隧道只暴露 /api/webhooks/github 与 /api/webhooks/gitlab 两个路径。';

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

/**
 * Webhook intake (Phase 7 §3.2–§3.5). Registered inside an encapsulated
 * Fastify plugin scope so the raw-buffer JSON parser and body limit only apply
 * to these two routes; every other route keeps the default parsers (§3.5).
 */
export function registerWebhookRoutes(app: FastifyInstance, options: { store: EventStore; registry: Registry; secrets: WebhookSecretStore }): void {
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

    /** Map to an event and fire-and-forget append (§3.7 fast-response). */
    function ingest(input: CloudEventInput | null): void {
      if (!input) return; // ping / unmapped action / unknown event → 200, not stored
      const repository = findRepoByCloudName(options.registry.list(true), input.platform, input.repoFullName);
      if (!repository) return; // unmatched repo → 200, not stored
      const mapped = mapCloudEvent(input, repository.id, new Date().toISOString());
      if (!mapped) return;
      // Validate before responding so a malformed detail can never enter the
      // store silently; the append itself must not be awaited (§3.7).
      EventSchema.parse({ ...mapped.event, id: mapped.id, seq: 1 });
      options.store.append({ ...mapped.event, id: mapped.id }).catch(error => {
        // Persist failures are logged without payload or secret material.
        console.error(`repo-watch: webhook event persist failed (${error instanceof Error ? error.message : 'unknown error'})`);
      });
    }

    scope.post('/api/webhooks/github', async (request, reply) => {
      let configured: boolean;
      try { configured = await options.secrets.isConfigured(); }
      catch (error) { if (secretUnreachable(error)) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); throw error; }
      if (!configured) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured');
      const raw = requireBody(request);
      let signatureValid: boolean;
      try { signatureValid = await options.secrets.verifyGithubSignature(raw, header(request, 'x-hub-signature-256')); }
      catch (error) { if (secretUnreachable(error)) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); throw error; }
      if (!signatureValid) throw new ApiError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Signature verification failed');
      const payload = parseJson(raw);
      const eventType = header(request, 'x-github-event');
      ingest(normalizeGithubWebhook(eventType, payload));
      return reply.code(200).send({ ok: true });
    });

    scope.post('/api/webhooks/gitlab', async (request, reply) => {
      // §3.2c: an unconfigured secret is 403, before token comparison.
      let configured: boolean;
      try { configured = await options.secrets.isConfigured(); }
      catch (error) { if (secretUnreachable(error)) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); throw error; }
      if (!configured) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured');
      const token = header(request, 'x-gitlab-token');
      let tokenValid: boolean;
      try { tokenValid = Boolean(token) && await options.secrets.constantTimeEquals(token); }
      catch (error) { if (secretUnreachable(error)) throw new ApiError(403, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured'); throw error; }
      if (!tokenValid) throw new ApiError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Token verification failed');
      const raw = requireBody(request);
      const payload = parseJson(raw);
      const headerEvent = header(request, 'x-gitlab-event');
      // Missing X-Gitlab-Event degrades to object_kind (§3.2b).
      const kind = headerEvent === 'Push Hook' ? 'push'
        : headerEvent === 'Merge Request Hook' ? 'merge_request'
        : headerEvent === 'Issue Hook' ? 'issue'
        : !headerEvent ? ['push', 'merge_request', 'issue'].find(candidate => payload.object_kind === candidate) ?? null
        : null;
      ingest(kind ? normalizeGitlabWebhook(kind, payload) : null);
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
