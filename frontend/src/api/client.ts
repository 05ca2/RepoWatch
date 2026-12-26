import { toApiClientError } from './errors';

/** 可注入 transport：生产/开发默认使用真实 fetch，测试注入 fake transport。 */
export type Transport = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export const fetchTransport: Transport = (input, init) => fetch(input, init);

export interface ApiClient {
  readonly transport: Transport;
  requestRaw(path: string, init?: RequestInit): Promise<Response>;
  request<T>(path: string, init?: RequestInit): Promise<T>;
  postJson<T>(path: string, body: unknown): Promise<T>;
}

export function createClient(transport: Transport = fetchTransport): ApiClient {
  async function requestRaw(path: string, init?: RequestInit): Promise<Response> {
    return transport(path, init);
  }

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await transport(path, init);
    if (!response.ok) {
      throw await toApiClientError(response);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  function postJson<T>(path: string, body: unknown): Promise<T> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
  }

  return { transport, requestRaw, request, postJson };
}
