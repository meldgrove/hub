import type { ErrorBody } from "@hub/shared/api/common";

/** An error response of the API, with its status, code and field messages. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Messages by field path, e.g. `{ "config.url": "Enter a URL" }`. */
    readonly fields?: Record<string, string>,
    /** The parsed response body, for answers that carry more than the error. */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | null | undefined | string[]>;

/** Builds `/api/v1<path>?<query>`, skipping empty values and repeating array values. */
export function apiUrl(path: string, query?: Query): string {
  const url = new URL(`/api/v1${path}`, window.location.origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item);
    else url.searchParams.set(key, String(value));
  }
  return url.pathname + url.search;
}

let onUnauthorized: (() => void) | undefined;

/** Called when the session has ended (401), e.g. to show the sign-in page. */
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

let stopped = false;

/** While stopped, every request fails without being sent: the session it was for has ended. */
export function stopRequests(stop: boolean) {
  stopped = stop;
}

/** `fetch` for the requests of the signed-in app: a 401 means the session has ended. */
export async function send(url: string, init: RequestInit): Promise<Response> {
  if (stopped) throw new ApiError(401, "unauthorized", "Your session ended");
  const response = await fetch(url, init);
  if (response.status === 401) onUnauthorized?.();
  return response;
}

/** Reads an API answer: its JSON, or the `ApiError` of an error status. */
export async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const body = data as Partial<ErrorBody> | { error?: unknown } | null;
    const error = body?.error;
    const details = error as Partial<ErrorBody["error"]> | undefined;
    if (response.status === 403 && details?.code === "verification_required") {
      const { verifyPasskey } = await import("./auth-client");
      await verifyPasskey();
    }
    throw new ApiError(
      response.status,
      details?.code ?? "internal_error",
      details?.message ?? `Request failed (${response.status})`,
      details?.fields,
      data,
    );
  }
  return data as T;
}

async function request<T>(
  method: string,
  path: string,
  options: { query?: Query; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await send(apiUrl(path, options.query), {
    method,
    credentials: "same-origin",
    headers:
      options.body === undefined
        ? { accept: "application/json" }
        : { accept: "application/json", "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  return parse<T>(response);
}

/** Typed calls to the REST API. Types come from @hub/shared/api/*. */
export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>("GET", path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal) =>
    request<T>("POST", path, { body: body ?? {}, query, signal }),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, { body: body ?? {} }),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, { body: body ?? {} }),
  delete: <T = void>(path: string, query?: Query) => request<T>("DELETE", path, { query }),
};

/** A user-facing message for any error. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}
