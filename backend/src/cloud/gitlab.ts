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

export async function listGitlabRepos(transport: FetchLike, token: string): Promise<CloudRepoSummary[]> {
  const result: CloudRepoSummary[] = [];
  await paginate(transport, token, 'https://gitlab.com/api/v4/projects?membership=true&simple=true&per_page=100', response => {
    if (response.status !== 200) throw new CloudHttpError(response.status, response.headers, response.body);
    for (const project of json<Record<string, unknown>[]>(response)) {
      const path = String(project.path_with_namespace ?? '');
      if (path.split('/').length !== 2) continue; // subgroups are out of scope
      result.push({ id: path, name: String(project.name ?? ''), url: assertAllowedRepoUrl(String(project.web_url ?? ''), 'gitlab.com') });
    }
    return false;
  });
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listGitlabEvents(transport: FetchLike, token: string, cloudId: string, knownEventId: string | null): Promise<{ events: UpstreamEvent[]; rateLimit: ReturnType<typeof readRateLimit> }> {
  const events: UpstreamEvent[] = [];
  let rateLimit = readRateLimit(new Headers());
  await paginate(transport, token,
    `https://gitlab.com/api/v4/projects/${encodeURIComponent(cloudId)}/events?per_page=100&sort=desc`,
    response => {
      rateLimit = readRateLimit(response.headers);
      if (response.status !== 200) throw new CloudHttpError(response.status, response.headers, response.body);
      for (const event of json<Record<string, unknown>[]>(response)) {
        const id = String(event.id ?? '');
        if (!id) continue;
        // GitLab ids are integers: numeric comparison, never lexicographic.
        if (knownEventId !== null && BigInt(id) <= BigInt(knownEventId)) return true;
        events.push({ id, raw: event });
      }
      return false;
    });
  return { events: events.reverse(), rateLimit };
}
