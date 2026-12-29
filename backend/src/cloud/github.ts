import { CloudHttpError, cloudGet, nextPageUrl, readRateLimit, type CloudResponse, type FetchLike } from './cloudClient';

export interface CloudRepoSummary { id: string; name: string; url: string; }
export interface UpstreamEvent { id: string; raw: Record<string, unknown>; }

function json<T>(response: CloudResponse): T {
  if (!Array.isArray(response.body)) throw new CloudHttpError(response.status, response.headers, response.body);
  return response.body as T;
}

function assertAllowedRepoUrl(url: string, origin: string): string {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error('CLOUD_URL_NOT_ALLOWED'); }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase().replace(/^www\./, '') !== origin || parsed.username || parsed.password) throw new Error('CLOUD_URL_NOT_ALLOWED');
  return url;
}

async function paginate(transport: FetchLike, token: string, first: string, visit: (response: CloudResponse) => boolean, etag: string | null = null): Promise<void> {
  let url: string | null = first;
  let pageEtag = etag;
  const seen = new Set<string>();
  while (url) {
    if (seen.has(url)) break; // defensive: never loop on a malformed Link header
    seen.add(url);
    // If-None-Match applies to the first page only; later pages carry their own state.
    const response = await cloudGet(transport, { url, token, etag: pageEtag });
    pageEtag = null;
    const stop = visit(response);
    if (stop || response.status >= 300) return;
    url = nextPageUrl(url, response.headers);
  }
}

export async function listGithubRepos(transport: FetchLike, token: string): Promise<CloudRepoSummary[]> {
  const result: CloudRepoSummary[] = [];
  await paginate(transport, token,
    'https://api.github.com/user/repos?per_page=100&affiliation=owner,collaborator,organization_member',
    response => {
      if (response.status !== 200) throw new CloudHttpError(response.status, response.headers, response.body);
      for (const repo of json<Record<string, unknown>[]>(response)) {
        const fullName = String(repo.full_name ?? '');
        if (!/^[^/]+\/[^/]+$/.test(fullName)) continue;
        result.push({ id: fullName, name: String(repo.name ?? ''), url: assertAllowedRepoUrl(String(repo.html_url ?? ''), 'github.com') });
      }
      return false;
    });
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listGithubEvents(transport: FetchLike, token: string, cloudId: string, knownEventId: string | null, etag: string | null): Promise<{ events: UpstreamEvent[]; etag: string | null; notModified: boolean; rateLimit: ReturnType<typeof readRateLimit> }> {
  const events: UpstreamEvent[] = [];
  let latestEtag: string | null = etag;
  let notModified = false;
  let rateLimit = readRateLimit(new Headers());
  let first = true;
  const [owner, repo] = cloudId.split('/');
  await paginate(transport, token, `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/events?per_page=100`, response => {
    rateLimit = readRateLimit(response.headers);
    if (first && response.status === 304) { notModified = true; return true; }
    first = false;
    if (response.status !== 200) throw new CloudHttpError(response.status, response.headers, response.body);
    latestEtag = response.headers.get('etag') ?? latestEtag;
    for (const event of json<Record<string, unknown>[]>(response)) {
      const id = String(event.id ?? '');
      if (!id) continue;
      if (knownEventId !== null && BigInt(id) <= BigInt(knownEventId)) return true; // reached the checkpoint
      events.push({ id, raw: event });
    }
    return false;
  }, etag);
  return { events: events.reverse(), etag: latestEtag, notModified, rateLimit };
}

export type StarCheckResult = { starred: true } | { starred: false } | { starred: null; reason: string };

/** Phase 10a §3.3: 204 = starred, 404 = not starred, other upstream failures
 * surface as a sanitized `null` reason — never tokens or raw upstream text. */
export async function checkStarred(transport: FetchLike, token: string | null, owner: string, repo: string): Promise<StarCheckResult> {
  if (!token) return { starred: null, reason: 'NO_CREDENTIAL' };
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('VALIDATION_FAILED');
  const url = `https://api.github.com/user/starred/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const response = await cloudGet(transport, { url, token });
  if (response.status === 204) return { starred: true };
  if (response.status === 404) return { starred: false };
  const rate = readRateLimit(response.headers);
  if (response.status === 401) return { starred: null, reason: 'CREDENTIAL_INVALID' };
  if (response.status === 429 || (response.status === 403 && (rate.remaining === 0 || response.headers.get('retry-after') !== null))) {
    return { starred: null, reason: 'RATE_LIMITED' };
  }
  return { starred: null, reason: 'UPSTREAM_ERROR' };
}
