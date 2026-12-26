/** 运行时常量（不从 @repo-watch/shared 引运行时值，避免把 CJS 包拉进 Vite 构建）。 */
export const PREVIEW_LIMIT_BYTES = 50 * 1024 * 1024;
export const COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/;
export const SSE_URL = '/api/events/stream';
