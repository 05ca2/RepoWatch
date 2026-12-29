import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { EventQuerySchema, RegisterRepositoryBodySchema } from '@repo-watch/shared';
import type { EventStore } from '../store/eventStore';
import type { Registry } from '../registry';
import { CredentialStore } from '../services/credentials';
import { listFiles, openFile } from '../services/fileService';
import { gitHistory } from '../services/gitHistory';
import { ApiError, cloudApiError, errorCode, hostOriginGuard } from './security';
import { WebhookSecretStore } from '../cloud/webhookSecret';
import { registerWebhookRoutes, webhookConfigResponse } from '../cloud/webhook';
import { CloudHttpError, type FetchLike } from '../cloud/cloudClient';
import { TokenStore, TokenStoreUnavailable, selectTokenStore } from '../secrets/tokenStore';
import { MirrorManager } from '../mirror/mirrorManager';
import { checkStarred } from '../cloud/github';
import { KeychainTokenStore } from '../secrets/keychainStore';
import { FileTokenStore } from '../secrets/fileTokenStore';
import { listGithubRepos } from '../cloud/github';
import { listGitlabRepos } from '../cloud/gitlab';
import { sseHub } from './sse';

export interface HttpServices {
  store: EventStore; registry: Registry; configFile: string;
  /** Phase 9 §3.1: injectable token store; defaults to probe→keychain/file. */
  tokenStore?: TokenStore;
  /** Phase 10a: injectable mirror manager (tests). Created lazily otherwise. */
  mirrorManager?: MirrorManager;
  watcherState?: (id: string) => 'running' | 'stopped' | 'error';
  frontendDist?: string;
  heartbeatMs?: number;
  onRepositoryStart?: (id: string) => Promise<void>;
  onRepositoryStop?: (id: string) => Promise<void>;
  onCredentialDeleted?: (platform: 'github' | 'gitlab') => Promise<void>;
  transport?: FetchLike;
}
const idSchema = z.string().uuid();
const credentialBody = z.object({ platform: z.enum(['github', 'gitlab']), token: z.string().min(1) });
function attachment(reply: FastifyReply, filename: string): void {
  reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(filename))}`);
}

export async function createServer(services: HttpServices): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  // Phase 9 §3.1: probe() decides keychain vs 0600 file fallback. Callers may
  // inject a TokenStore (tests / daemon-managed migration); the default builds
  // one here. Note: daemon-managed migration passes its already-selected store.
  const tokenStore = services.tokenStore ?? await selectTokenStore(new KeychainTokenStore(), new FileTokenStore(path.dirname(services.configFile)));
  const credentials = new CredentialStore(services.configFile, tokenStore);
  // Phase 10a §3.1: mirrors live under the control home (700).
  // Phase 10a §3.1: mirrors live under the control home; tests pass configFile
  // inside their temp home, so the default root follows the config location.
  const mirrorManager = services.mirrorManager ?? new MirrorManager({ controlRoot: path.dirname(services.configFile) });
  const webhookSecrets = new WebhookSecretStore(tokenStore);
  const transport: FetchLike = services.transport ?? { fetch: globalThis.fetch, now: () => Date.now() };
  const hub = sseHub(services.store);
  const heartbeat = setInterval(() => hub.heartbeat(), services.heartbeatMs ?? 15_000);
  heartbeat.unref();
  app.addHook('onRequest', hostOriginGuard);
  app.setErrorHandler((error, _request, reply) => {
    const apiError = errorCode(error);
    void reply.code(apiError.statusCode).type('application/json; charset=utf-8').send({ error: { code: apiError.code, message: apiError.message, ...(apiError.details ? { details: apiError.details } : {}) } });
  });
  app.addHook('onClose', async () => { clearInterval(heartbeat); hub.close(); });

  function repo(id: string, allowArchived = true) {
    const parsed = idSchema.parse(id);
    const repository = services.registry.get(parsed);
    if (!repository) throw new ApiError(404, 'REPO_NOT_FOUND', 'Repository not found');
    if (!allowArchived && repository.archived) throw new ApiError(410, 'REPO_ARCHIVED', 'Repository is archived');
    return repository;
  }
  /** Phase 10a §3.2: local → repo.path; cloud → mirror dir (after state guard). */
  function fileRoot(id: string): { repository: ReturnType<typeof repo>; root: string } {
    const repository = repo(id, false);
    if (repository.type === 'local') {
      if (!repository.path) throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a local repository');
      return { repository, root: repository.path };
    }
    const mirror = mirrorManager.status(repository.id);
    if (mirror.status === 'syncing') throw new ApiError(409, 'MIRROR_SYNCING', 'Mirror is syncing, please retry shortly');
    if (mirror.status === 'error') throw new ApiError(502, 'MIRROR_ERROR', mirror.message ?? 'Mirror is unavailable');
    return { repository, root: mirrorManager.dirFor(repository.id) };
  }

  app.get('/api/repos', async request => services.registry.list((request.query as { includeArchived?: string }).includeArchived === '1'));
  app.post('/api/repos', async (request, reply) => {
    const body = RegisterRepositoryBodySchema.parse(request.body);
    if (body.type !== 'local' && !(await credentials.has(body.credentialId))) throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found');
    // Never send a token to a platform it was not issued for.
    if (body.type !== 'local' && (await credentials.platformOf(body.credentialId)) !== body.type) throw new ApiError(400, 'VALIDATION_FAILED', 'Credential platform does not match repository type');
    const result = body.type === 'local' ? await services.registry.registerLocal(body) : await services.registry.registerCloud(body);
    // Phase 10a §3.1: cloud registration kicks off an async mirror clone.
    if (body.type !== 'local') void mirrorManager.ensureMirror(result.repository.id, result.repository.remoteUrl ?? body.remoteUrl).catch(() => undefined);
    await services.onRepositoryStart?.(result.repository.id);
    return reply.code(result.restored ? 200 : 201).send(result.repository);
  });
  app.post('/api/repos/scan', async request => services.registry.scan(z.object({ parentPath: z.string() }).parse(request.body).parentPath));
  app.delete('/api/repos/:id', async (request, reply) => {
    const repository = repo((request.params as { id: string }).id);
    services.registry.archive(repository.id);
    await services.onRepositoryStop?.(repository.id);
    return reply.code(204).send();
  });
  app.get('/api/repos/:id/events', async request => {
    const repository = repo((request.params as { id: string }).id);
    const query = EventQuerySchema.parse(request.query);
    return services.store.query({ ...query, repoId: repository.id });
  });
  app.get('/api/events/stream', async (request, reply) => {
    const last = request.headers['last-event-id'];
    await hub.connect(reply, Array.isArray(last) ? last[0] : last);
    return reply;
  });

  app.get('/api/repos/:id/files', async request => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string().optional() }).parse(request.query);
    return listFiles(root, query.path);
  });
  app.get('/api/repos/:id/file', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string() }).parse(request.query);
    const file = await openFile(root, query.path, true);
    reply.type(file.mime!).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', 'sandbox');
    return reply.send(fs.createReadStream(file.path));
  });
  app.get('/api/repos/:id/file/download', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string() }).parse(request.query);
    const file = await openFile(root, query.path, false);
    reply.type('application/octet-stream').header('X-Content-Type-Options', 'nosniff'); attachment(reply, file.path);
    return reply.send(fs.createReadStream(file.path));
  });
  app.get('/api/repos/:id/file/history', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string(), ref: z.string().regex(/^[0-9a-f]{40}$/), download: z.string().optional() }).parse(request.query);
    const file = await gitHistory(root, query.ref, query.path, query.download !== '1');
    if (query.download === '1') { reply.type('application/octet-stream'); attachment(reply, query.path); }
    else reply.type(file.mime!).header('Content-Security-Policy', 'sandbox');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(file.content);
  });

  app.get('/api/cloud/repos', async request => {
    const { platform } = z.object({ platform: z.enum(['github', 'gitlab']) }).parse(request.query);
    let token: string | null;
    try { token = await credentials.getTokenForPlatform(platform); }
    catch (error) { if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable'); throw error; }
    if (!token) throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'No credential for this platform');
    try {
      return platform === 'github' ? await listGithubRepos(transport, token) : await listGitlabRepos(transport, token);
    } catch (error) {
      if (error instanceof CloudHttpError) throw cloudApiError(error);
      if ((error as Error).message === 'CLOUD_URL_NOT_ALLOWED') throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Upstream returned a URL outside the allowlist');
      throw error;
    }
  });
  app.post('/api/credentials', async (request, reply) => {
    const body = credentialBody.parse(request.body);
    try { return reply.code(201).send(await credentials.create(body.platform, body.token)); }
    catch (error) {
      if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable');
      throw error;
    }
  });
  app.get('/api/credentials', async () => credentials.list());
  app.delete('/api/credentials/:id', async (request, reply) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    let platform: 'github' | 'gitlab' | undefined;
    try { platform = await credentials.platformOf(id); await credentials.delete(id); }
    catch (error) {
      if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable');
      throw error;
    }
    // A deleted credential must stop every poller that depended on it.
    if (platform) await services.onCredentialDeleted?.(platform);
    return reply.code(204).send();
  });
  const startedAt = Date.now();
  app.get('/api/status', async () => ({
    uptime: Math.floor((Date.now() - startedAt) / 1000),
    repos: services.registry.list().map(repository => ({ id: repository.id, lastSyncedAt: repository.lastSyncedAt, watcherState: services.watcherState?.(repository.id) ?? 'stopped' })),
  }));

  // Phase 7 webhook intake: encapsulated scope (raw buffer parser + 1MB limit
  // live only here), Host/Origin exempt via security.ts, secret management.
  registerWebhookRoutes(app, { store: services.store, registry: services.registry, secrets: webhookSecrets });

  // Phase 10a: mirror status / manual sync (202, idempotent while syncing).
  // Exposed for tests that need to drive the same manager the routes use.
  (app as unknown as { mirrorManager: MirrorManager }).mirrorManager = mirrorManager;
  app.get('/api/repos/:id/mirror', async request => {
    const repository = repo((request.params as { id: string }).id);
    const mirror = mirrorManager.status(repository.id);
    return mirror.status === 'error'
      ? { status: mirror.status, lastSyncedAt: mirror.lastSyncedAt, message: mirror.message }
      : { status: mirror.status, lastSyncedAt: mirror.lastSyncedAt };
  });
  app.post('/api/repos/:id/mirror/sync', async (request, reply) => {
    const repository = repo((request.params as { id: string }).id);
    if (repository.type === 'local') throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a cloud repository');
    if (!repository.remoteUrl) throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Missing remote URL');
    const mirror = mirrorManager.sync(repository.id, repository.remoteUrl);
    return reply.code(202).send({ status: mirror.status, lastSyncedAt: mirror.lastSyncedAt });
  });

  // Phase 10a §3.3: GitHub star detection with the stored PAT.
  app.get('/api/github/starred', async request => {
    const { owner, repo: repoName } = z.object({ owner: z.string().min(1), repo: z.string().min(1) }).parse(request.query);
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repoName)) throw new ApiError(400, 'VALIDATION_FAILED', 'owner/repo contain invalid characters');
    let token: string | null;
    try { token = await credentials.getTokenForPlatform('github'); }
    catch (error) { if (error instanceof TokenStoreUnavailable) return { starred: null, reason: 'TOKEN_STORE_UNAVAILABLE' }; throw error; }
    try {
      return await checkStarred(transport, token, owner, repoName);
    } catch (error) {
      if ((error as Error).message === 'VALIDATION_FAILED') throw new ApiError(400, 'VALIDATION_FAILED', 'owner/repo contain invalid characters');
      return { starred: null, reason: 'UPSTREAM_ERROR' };
    }
  });
  app.get('/api/webhook/config', async () => webhookConfigResponse(webhookSecrets));
  app.post('/api/webhook/secret/rotate', async (_request, reply) => {
    let secret: string;
    try { secret = await webhookSecrets.rotate(); }
    catch (error) { if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable'); throw error; }
    // The one contract-sanctioned plaintext response; the old secret is now
    // dead and every platform hook must be updated by the user.
    return reply.code(201).send({ secret });
  });

  if (services.frontendDist && fs.existsSync(path.join(services.frontendDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: services.frontendDist, index: ['index.html'] });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.type('text/html; charset=utf-8').send(fs.createReadStream(path.join(services.frontendDist!, 'index.html')));
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    });
  }
  return app;
}

export async function listenServer(app: FastifyInstance, port = 6500): Promise<void> {
  try { await app.listen({ host: '127.0.0.1', port }); }
  catch (error) { throw new Error(`Unable to listen on 127.0.0.1:${port}; run repo-watch status (${(error as Error).message})`); }
}
