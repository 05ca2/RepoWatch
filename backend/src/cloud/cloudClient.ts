/** Injectable transport: tests supply a fake fetch and clock, never real network. */
export interface FetchLike { fetch: typeof fetch; now: () => number; }
export interface CloudRequest { url: string; token: string; etag?: string | null; }
export interface CloudResponse { status: number; headers: Headers; body: unknown; }
export class CloudHttpError extends Error {
  constructor(readonly status: number, readonly headers: Headers, readonly body: unknown) { super(`cloud upstream responded ${status}`); }
}

export interface CloudRateLimit { remaining: number | null; resetAt: string | null; retryAfterMs: number | null; }

function seconds(value: string | null): number | null {
  if (value === null) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  // Retry-After may also be an HTTP-date.
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : null;
}

export function readRateLimit(headers: Headers): CloudRateLimit {
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const remaining = remainingRaw === null ? null : Number(remainingRaw);
  const reset = seconds(headers.get('x-ratelimit-reset'));
  const retry = seconds(headers.get('retry-after'));
  return {
    remaining: remaining !== null && Number.isFinite(remaining) ? remaining : null,
    resetAt: reset === null ? null : new Date(reset * 1000).toISOString(),
    retryAfterMs: retry === null ? null : retry * 1000,
  };
}

/** Official API hosts only. Repository URLs are never used to build API calls. */
export function assertOfficialApi(url: string): void {
  const parsed = new URL(url);
  const github = parsed.origin === 'https://api.github.com';
  const gitlab = parsed.origin === 'https://gitlab.com' && parsed.pathname.startsWith('/api/v4/');
  if (!github && !gitlab) throw new Error('CLOUD_URL_NOT_ALLOWED');
  if (parsed.username || parsed.password) throw new Error('CLOUD_URL_NOT_ALLOWED');
}

export async function cloudGet(transport: FetchLike, request: CloudRequest): Promise<CloudResponse> {
  assertOfficialApi(request.url);
  const response = await transport.fetch(request.url, {
    method: 'GET',
    // Redirects are never followed: a redirect could leave the allowlist.
    redirect: 'manual',
    headers: {
      authorization: `Bearer ${request.token}`,
      accept: 'application/json',
      'user-agent': 'repo-watch/0.1',
      ...(request.etag ? { 'if-none-match': request.etag } : {}),
    },
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) { try { body = JSON.parse(text); } catch { body = null; } }
  return { status: response.status, headers: response.headers, body };
}

export function nextPageUrl(url: string, headers: Headers): string | null {
  const link = headers.get('link');
  if (link) {
    for (const part of link.split(',')) {
      const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part.trim());
      if (match) return match[1];
    }
    return null;
  }
  const next = headers.get('x-next-page');
  if (next) {
    const parsed = new URL(url);
    parsed.searchParams.set('page', next);
    return parsed.toString();
  }
  return null;
}
