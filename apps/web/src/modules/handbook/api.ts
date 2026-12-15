import { api as hubApi, apiUrl as hubApiUrl, parse, send } from "@/lib/api";

export { ApiError, errorMessage } from "@/lib/api";

type Query = Parameters<typeof hubApiUrl>[1];

/** The Handbook's API lives under `/api/v1/handbook`; paths here start after it. */
const at = (path: string) => `/handbook${path}`;

/** `/api/v1/handbook<path>?<query>`. */
export function apiUrl(path: string, query?: Query): string {
  return hubApiUrl(at(path), query);
}

/** Reads an answer of the API: its JSON, or the `ApiError` of an error status. */
export const parseResponse = parse;

/** Uploads one file as multipart form data (field `file`). */
async function upload<T>(path: string, file: File, signal?: AbortSignal): Promise<T> {
  const body = new FormData();
  body.append("file", file);
  const response = await send(apiUrl(path), {
    method: "POST",
    credentials: "same-origin",
    headers: { accept: "application/json" },
    body,
    signal,
  });
  return parse<T>(response);
}

/** Typed calls to the Handbook's API. Types come from @hub/shared/api/handbook/*. */
export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => hubApi.get<T>(at(path), query, signal),
  post: <T>(path: string, body?: unknown, query?: Query) => hubApi.post<T>(at(path), body, query),
  put: <T>(path: string, body?: unknown) => hubApi.put<T>(at(path), body),
  patch: <T>(path: string, body?: unknown) => hubApi.patch<T>(at(path), body),
  delete: <T = void>(path: string, query?: Query) => hubApi.delete<T>(at(path), query),
  upload: <T>(path: string, file: File, signal?: AbortSignal) => upload<T>(path, file, signal),
};
