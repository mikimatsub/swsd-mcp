import { downloadAttachment, type AttachmentDownload } from './attachmentDownload.js';
import type { Env } from '../config/env.js';
import { buildHeaders } from './headers.js';
import { serializeQuery } from './query.js';
import { bodyPagination, extractPagination, type PaginationMeta } from './pagination.js';
import { SwsdDecodeError, SwsdHttpError, SwsdNetworkError } from './errors.js';
import { redactValue } from '../utils/secrets.js';
import { record } from './recordShape.js';

export interface SwsdGetResult<T> {
  body: T;
  pagination: PaginationMeta;
  headers: Headers;
  lastPage?: number;
  collection?: URL;
}

export interface SwsdRawResult {
  body: unknown;
  headers: Headers;
  status: number;
}

interface SwsdRequestOptions {
  /** Skip automatic retries and cap this request's timeout below the configured maximum. */
  singleAttemptTimeoutMs?: number;
}

export interface SwsdRequestInit extends SwsdRequestOptions {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface SwsdMutationResult<T> {
  body: T;
  headers: Headers;
  status: number;
}

interface SwsdGetOptions extends SwsdRequestOptions {
  detail?: true;
  pagination?: 'body';
}

export interface SwsdClient {
  download(path: string, maxBytes: number): Promise<AttachmentDownload>;
  get<T = unknown>(path: string, params?: Record<string, unknown>, collectionKey?: string, options?: SwsdGetOptions): Promise<SwsdGetResult<T>>;
  post<T = unknown>(path: string, body: unknown): Promise<SwsdMutationResult<T>>;
  put<T = unknown>(path: string, body: unknown): Promise<SwsdMutationResult<T>>;
  delete<T = unknown>(path: string, options?: SwsdRequestOptions): Promise<SwsdMutationResult<T>>;
  rawRequest(path: string, init: SwsdRequestInit): Promise<SwsdRawResult>;
}

export interface CreateClientOpts {
  env: Env;
  token: string;
}

const DEFAULT_PER_PAGE = 25;
const RETRY_BASE_DELAY_MS = 250;

export function createSwsdClient({ env, token }: CreateClientOpts): SwsdClient {
  const baseUrl = env.SWSD_BASE_URL.replace(/\/+$/, '');
  const maxRetries = env.SWSD_RETRY_MAX_ATTEMPTS;

  async function fetchWithRetry(
    url: string,
    init: RequestInit,
    retryable: boolean,
    timeoutMs: number,
  ): Promise<Response> {
    let attempt = 0;
    let delay = RETRY_BASE_DELAY_MS;
    while (true) {
      try {
        // Per-request timeout via AbortSignal.timeout. If the call hangs,
        // fetch rejects with DOMException name "TimeoutError" — handled
        // by the catch below and retried for GET unless explicitly disabled.
        const res = await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (retryable && (res.status === 429 || res.status >= 500) && attempt < maxRetries) {
          const ra = res.headers.get('retry-after');
          const wait = ra ? Math.max(delay, parseRetryAfter(ra)) : delay;
          await sleep(wait);
          attempt++;
          delay *= 2;
          continue;
        }
        return res;
      } catch (e) {
        if (retryable && attempt < maxRetries) {
          await sleep(delay);
          attempt++;
          delay *= 2;
          continue;
        }
        throw new SwsdNetworkError(e, token);
      }
    }
  }

  async function rawRequest(path: string, init: SwsdRequestInit): Promise<SwsdRawResult> {
    const qs = init.query ? serializeQuery(init.query) : '';
    const url = `${baseUrl}${ensureLeadingSlash(path)}${qs ? `?${qs}` : ''}`;
    const method = (init.method ?? 'GET').toUpperCase();
    const isRetryable = method === 'GET' && init.singleAttemptTimeoutMs === undefined;
    const timeoutMs = Math.min(env.SWSD_REQUEST_TIMEOUT_MS, init.singleAttemptTimeoutMs ?? env.SWSD_REQUEST_TIMEOUT_MS);

    const isMultipart =
      typeof FormData !== 'undefined' && init.body instanceof FormData;
    const headers = buildHeaders(env, token, init.headers);
    if (isMultipart) {
      delete headers['Content-Type'];
    }

    const requestInit: RequestInit = {
      method,
      headers,
      redirect: 'manual',
    };
    if (init.body !== undefined) {
      requestInit.body =
        typeof init.body === 'string' || isMultipart
          ? (init.body as RequestInit['body'])
          : JSON.stringify(init.body);
    }

    const res = await fetchWithRetry(url, requestInit, isRetryable, timeoutMs);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      await res.body?.cancel().catch(() => undefined);
      throw new SwsdHttpError(res.status, 'SWSD redirect was not followed. Check SWSD_BASE_URL and tenant region.');
    }

    const contentType = res.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json') || contentType.includes('+json');
    let body: unknown;
    try {
      const text = await res.text();
      // An empty body on a write is not a decode error: the write may already
      // have been applied, and failing it would invite a duplicate retry.
      // Reads must return a document, so an empty GET body still fails.
      const allowsEmpty = method !== 'GET' || res.status === 204 || res.status === 205;
      body = isJson ? text.trim() === '' && allowsEmpty ? null : JSON.parse(text) : text;
    } catch {
      // The request has already reached SWSD. Do not retry a decode failure,
      // or retain parse/body-read exceptions that may contain response data.
      if (res.ok) throw new SwsdDecodeError(res.status);
      throw new SwsdHttpError(res.status, 'Could not decode the SWSD error response.', res.headers.get('retry-after') ?? undefined);
    }

    if (!res.ok) {
      throw new SwsdHttpError(res.status, body, res.headers.get('retry-after') ?? undefined, token);
    }
    return { body: redactValue(body, token), headers: res.headers, status: res.status };
  }

  return {
    rawRequest,
    download: (path, maxBytes) => downloadAttachment(env, token, path, maxBytes),
    async get<T>(
      path: string,
      params: Record<string, unknown> = {},
      collectionKey?: string,
      options?: SwsdGetOptions,
    ): Promise<SwsdGetResult<T>> {
      const page = coerceInt(params.page, 1);
      const perPage = coerceInt(params.per_page, DEFAULT_PER_PAGE);
      const merged = options?.detail ? params : { ...params, page, per_page: perPage };
      const { body, headers } = await rawRequest(path, {
        method: 'GET', query: merged, singleAttemptTimeoutMs: options?.singleAttemptTimeoutMs,
      });
      const rows = collectionKey ? record(body)?.[collectionKey] ?? body : body;
      const bodyLength = Array.isArray(rows) ? rows.length : 1;
      const collection = new URL(baseUrl + ensureLeadingSlash(path));
      if (options?.pagination === 'body') {
        return { body: body as T, headers, pagination: bodyPagination(page, perPage, bodyLength), collection };
      }
      const { lastPage, ...pagination } = extractPagination(headers, page, perPage, bodyLength, collection);
      return { body: body as T, pagination, headers, lastPage, collection };
    },
    async post<T>(path: string, body: unknown): Promise<SwsdMutationResult<T>> {
      const res = await rawRequest(path, { method: 'POST', body });
      return { body: res.body as T, headers: res.headers, status: res.status };
    },
    async delete<T>(path: string, options?: SwsdRequestOptions): Promise<SwsdMutationResult<T>> {
      const res = await rawRequest(path, { method: 'DELETE', ...options });
      return { body: res.body as T, headers: res.headers, status: res.status };
    },
    async put<T>(path: string, body: unknown): Promise<SwsdMutationResult<T>> {
      const res = await rawRequest(path, { method: 'PUT', body });
      return { body: res.body as T, headers: res.headers, status: res.status };
    },
  };
}

function coerceInt(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n) && Number.isInteger(n)) return n;
  }
  return fallback;
}

function ensureLeadingSlash(p: string): string {
  return p.startsWith('/') ? p : `/${p}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryAfter(value: string): number {
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return 1000;
}
