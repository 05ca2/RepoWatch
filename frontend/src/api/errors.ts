import { PREVIEW_LIMIT_BYTES } from '../constants';
import type { ApiErrorBody } from '../types';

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

/** 与后端固定错误 code 对齐的用户可读文案（Phase 3 spec §4.1）。 */
export const ERROR_MESSAGES: Record<string, string> = {
  REPO_ALREADY_EXISTS: '已监控',
  FILE_TOO_LARGE: '超过 50MB 仅可下载',
  NOT_PREVIEWABLE: '该类型不可预览，仅可下载',
  REPO_ARCHIVED: '已取消监控',
  PATH_NOT_FOUND: '路径无效',
  PATH_NOT_ALLOWED: '路径无效',
  CREDENTIAL_EXISTS: '该平台凭据已存在',
  VALIDATION_FAILED: '输入格式有误',
  REPO_NOT_FOUND: '仓库不存在',
  FORBIDDEN: '权限不足',
  NOT_IMPLEMENTED: '云端集成在 Phase 4 提供',
  CREDENTIAL_NOT_FOUND: '先添加凭据',
  CREDENTIAL_INVALID: 'token 失效，请删除重加',
  CLOUD_RATE_LIMITED: '上游限流，稍后重试',
  INTERNAL_ERROR: '服务内部错误',
  MIRROR_SYNCING: '镜像同步中，请稍后再试',
  MIRROR_ERROR: '镜像同步失败，文件暂不可用',
  TASK_RUNNING: '任务正在运行中，请等待完成',
  TASK_ARCHIVED: '自动化已归档，请先取消归档',
  TASK_NOT_FOUND: '自动化任务不存在',
  AGENT_NOT_FOUND: '智能体未安装，请先在智能体面板查看检测结果',
};

export function errorMessage(error: unknown, fallback = '请求失败'): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'FILE_TOO_LARGE') {
      const limitBytes =
        typeof error.details?.limitBytes === 'number'
          ? error.details.limitBytes
          : PREVIEW_LIMIT_BYTES;
      const limitMb = Math.round(limitBytes / (1024 * 1024));
      return `超过 ${limitMb}MB 仅可下载`;
    }
    if (error.code === 'CLOUD_RATE_LIMITED') {
      const retryAfterMs = error.details?.retryAfterMs;
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        return `${ERROR_MESSAGES.CLOUD_RATE_LIMITED}（约 ${Math.ceil(retryAfterMs / 1000)} 秒后可重试）`;
      }
      return ERROR_MESSAGES.CLOUD_RATE_LIMITED;
    }
    return ERROR_MESSAGES[error.code] ?? (error.message || fallback);
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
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
  let message = `请求失败（${response.status}）`;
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
