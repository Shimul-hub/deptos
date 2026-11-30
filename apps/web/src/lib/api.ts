import type { z } from 'zod';
import { apiErrorSchema, ERROR_CODES } from '@damp/shared';

/** An error returned by the API, or a failure to reach it at all. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True when the server could not be reached (offline, API stopped). */
  get isNetworkError() {
    return this.status === 0;
  }

  /** Per-field problems reported by the server, if any. */
  get fieldErrors(): { path: string; message: string }[] {
    if (!Array.isArray(this.details)) return [];
    return this.details.filter(
      (item): item is { path: string; message: string } =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { path?: unknown }).path === 'string' &&
        typeof (item as { message?: unknown }).message === 'string',
    );
  }
}

interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Validates the response so a backend change cannot silently break the UI. */
  schema?: z.ZodType<T>;
  /** Some endpoints (health) return a useful body with a non-2xx status. */
  acceptStatuses?: number[];
  signal?: AbortSignal;
}

const networkError = () =>
  new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection.');

async function send(path: string, options: RequestOptions<unknown>) {
  const { method = 'GET', body, signal } = options;
  const isFormData = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      // A FormData body (file upload) sets its own multipart content type.
      headers:
        body === undefined || isFormData ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw networkError();
  }

  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // A non-JSON body means the request never reached the API (e.g. dev proxy with the API down).
    throw networkError();
  }
  return { response, data };
}

// The access token lasts 15 minutes. When it runs out the API answers 401
// and we quietly exchange the refresh token for a new one, once, however
// many requests noticed at the same time.
const REFRESHABLE_CODES = new Set(['ACCESS_TOKEN_EXPIRED', ERROR_CODES.UNAUTHENTICATED]);
let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  refreshInFlight ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export async function apiRequest<T>(path: string, options: RequestOptions<T> = {}): Promise<T> {
  const { schema, acceptStatuses = [] } = options;

  let { response, data } = await send(path, options);

  if (response.status === 401 && path !== '/auth/refresh') {
    const code = apiErrorSchema.safeParse(data).data?.error.code;
    if (code && REFRESHABLE_CODES.has(code) && (await refreshSession())) {
      ({ response, data } = await send(path, options));
    }
  }

  if (!response.ok && !acceptStatuses.includes(response.status)) {
    const parsed = apiErrorSchema.safeParse(data);
    if (parsed.success) {
      const { code, message, details, requestId } = parsed.data.error;
      throw new ApiError(response.status, code, message, details, requestId);
    }
    throw new ApiError(
      response.status,
      ERROR_CODES.INTERNAL_ERROR,
      'Something went wrong. Please try again.',
    );
  }

  return schema ? schema.parse(data) : (data as T);
}

/** A message that is safe to show for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Something went wrong. Please try again.';
}
