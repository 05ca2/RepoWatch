import { PREVIEW_LIMIT_BYTES } from '../constants';
import { tr } from '../i18n/translate';
import type { ApiErrorBody } from '../types';


const ERROR_CODES = [
  'REPO_ALREADY_EXISTS', 'FILE_TOO_LARGE', 'NOT_PREVIEWABLE', 'REPO_ARCHIVED',
  'PATH_NOT_FOUND', 'PATH_NOT_ALLOWED', 'CREDENTIAL_EXISTS', 'VALIDATION_FAILED',
  'REPO_NOT_FOUND', 'FORBIDDEN', 'NOT_IMPLEMENTED', 'CREDENTIAL_NOT_FOUND',
  'CREDENTIAL_INVALID', 'CLOUD_RATE_LIMITED', 'INTERNAL_ERROR', 'MIRROR_SYNCING',
  'MIRROR_ERROR', 'TASK_RUNNING', 'TASK_ARCHIVED', 'TASK_NOT_FOUND',
  'AGENT_NOT_FOUND',
] as const;

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** 与后端固定错误 code 对齐的用户可读文案（按当前语言动态取值）。 */
export const ERROR_MESSAGES: Record<string, string> = new Proxy({} as Record<string, string>, {
  get(_target, prop) {
    if (typeof prop !== 'string') return undefined;
    const key = `error.${prop}`;
    if (ERROR_CODES.includes(prop as (typeof ERROR_CODES)[number])) {
      return tr(key);
    }
    return undefined;
  },
  ownKeys: () => [...ERROR_CODES],
  getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
});

export function errorMessage(error: unknown, fallback?: string): string {
  const defaultFallback = tr('error.fallback');
  if (error instanceof ApiClientError) {
    if (error.code === 'FILE_TOO_LARGE') {
      const limitBytes =
        typeof error.details?.limitBytes === 'number'
          ? error.details.limitBytes
          : PREVIEW_LIMIT_BYTES;
      const limitMb = Math.round(limitBytes / (1024 * 1024));
      return tr('error.fileTooLarge', { limitMb });
    }
    if (error.code === 'CLOUD_RATE_LIMITED') {
      const retryAfterMs = error.details?.retryAfterMs;
      const base = ERROR_MESSAGES.CLOUD_RATE_LIMITED;
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        return tr('error.rateLimitedRetry', {
          base,
          seconds: Math.ceil(retryAfterMs / 1000),
        });
      }
      return base;
    }
    return ERROR_MESSAGES[error.code] ?? (error.message || (fallback ?? defaultFallback));
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback ?? defaultFallback;
}

const STATUS_CODE_FALLBACK: Record<number, string> = {
  400: 'VALIDATION_FAILED',
  401: 'CREDENTIAL_INVALID',
  403: 'FORBIDDEN',
  404: 'REPO_NOT_FOUND',
  409: 'REPO_ALREADY_EXISTS',
  410: 'REPO_ARCHIVED',
  413: 'FILE_TOO_LARGE',
  415: 'NOT_PREVIEWABLE',
  422: 'PATH_NOT_ALLOWED',
  429: 'CLOUD_RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'MIRROR_ERROR',
};

export async function toApiClientError(response: Response): Promise<ApiClientError> {
  let code = STATUS_CODE_FALLBACK[response.status] ?? `HTTP_${response.status}`;
  let message = tr('error.statusFallback', { status: response.status });
  let details: Record<string, unknown> | undefined;
  try {
    const payload = (await response.json()) as ApiErrorBody;
    if (payload.error) {
      code = payload.error.code ?? code;
      message = payload.error.message ?? message;
      details = payload.error.details;
    }
  } catch {
    // 非 JSON 错误体，保留状态码兜底
  }
  return new ApiClientError(code, message, response.status, details);
}
