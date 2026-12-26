import type { FastifyReply, FastifyRequest } from 'fastify';
import { CloudHttpError, readRateLimit } from '../cloud/cloudClient';

export class ApiError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly details?: Record<string, unknown>) { super(message); }
}

export function errorCode(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const code = error instanceof Error ? error.message : '';
  const known: Record<string, [number, string]> = {
    REPO_ALREADY_EXISTS: [409, 'REPO_ALREADY_EXISTS'], REPO_NOT_FOUND: [404, 'REPO_NOT_FOUND'],
    CREDENTIAL_EXISTS: [409, 'CREDENTIAL_EXISTS'], CREDENTIAL_NOT_FOUND: [404, 'CREDENTIAL_NOT_FOUND'],
    PATH_NOT_ALLOWED: [422, 'PATH_NOT_ALLOWED'], CLOUD_SUBGROUP_NOT_SUPPORTED: [422, 'VALIDATION_FAILED'], PATH_NOT_FOUND: [404, 'PATH_NOT_FOUND'],
    FILE_TOO_LARGE: [413, 'FILE_TOO_LARGE'], NOT_PREVIEWABLE: [415, 'NOT_PREVIEWABLE'], VALIDATION_FAILED: [400, 'VALIDATION_FAILED'],
  };
  if (known[code]) return new ApiError(known[code][0], known[code][1], code, code === 'FILE_TOO_LARGE' ? { limitBytes: 52428800 } : undefined);
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return new ApiError(404, 'PATH_NOT_FOUND', 'Path not found');
  if ((error as { name?: string })?.name === 'ZodError') return new ApiError(400, 'VALIDATION_FAILED', 'Request validation failed');
  if ((error as { code?: string })?.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || (error as { code?: string })?.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') return new ApiError(400, 'VALIDATION_FAILED', 'Invalid JSON body');
  return new ApiError(500, 'INTERNAL_ERROR', 'Internal server error');
}

/** Map an upstream cloud response to the Phase 4 §3.7 status/code table. */
export function cloudApiError(error: CloudHttpError): ApiError {
  const rate = readRateLimit(error.headers);
  if (error.status === 401) return new ApiError(401, 'CREDENTIAL_INVALID', 'Credential is invalid; delete it and add a new one');
  if (error.status === 429 || (error.status === 403 && (rate.remaining === 0 || error.headers.get('retry-after') !== null))) {
    return new ApiError(429, 'CLOUD_RATE_LIMITED', 'Cloud provider rate limited the request', {
      ...(rate.retryAfterMs !== null ? { retryAfterMs: rate.retryAfterMs } : {}),
      ...(rate.resetAt !== null ? { resetAt: rate.resetAt } : {}),
    });
  }
  if (error.status === 403) return new ApiError(403, 'FORBIDDEN', 'Cloud provider denied the request');
  if (error.status === 404) return new ApiError(404, 'REPO_NOT_FOUND', 'Repository not found or not accessible');
  // Stay inside the fixed §3.7 code table: an unexpected upstream status is an
  // internal error with a desensitized message.
  return new ApiError(500, 'INTERNAL_ERROR', 'Cloud provider returned an unexpected response');
}

export async function hostOriginGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.headers.host !== '127.0.0.1:6500' && request.headers.host !== 'localhost:6500') {
    return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Host is not allowed' } });
  }
  if (!['POST', 'DELETE', 'PUT', 'PATCH'].includes(request.method)) return;
  const origin = request.headers.origin;
  const allowed = ['http://127.0.0.1:6500', 'http://localhost:6500'];
  if (process.env.NODE_ENV === 'development') allowed.push('http://localhost:5173', 'http://127.0.0.1:5173');
  if (!origin || !allowed.includes(origin)) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Origin is not allowed' } });
}
