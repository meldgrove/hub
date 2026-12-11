import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { AgentPrincipal } from "../../agents/principal";
import type { AppEnv } from "../../http/env";
import { errorResponse } from "../../http/error-response";
import { markAppRequest } from "./principal";
import routes from "./routes";

/**
 * The MCP tools (`tools.ts`) call the module's routes in-process, as the AI
 * app's person: every call runs through the same routes and services as a
 * request of the web app (access, validation, change set rules), and the
 * routes see that an AI app makes it (`principalOf`).
 */

/** An error answer of the API: status, stable code, a message for people, field messages. */
export class ApiCallError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiCallError";
  }
}

export type Query = Record<string, string | number | boolean | undefined | null>;

export type ApiClient = {
  get<T = unknown>(path: string, query?: Query): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  put<T = unknown>(path: string, body: unknown): Promise<T>;
  patch<T = unknown>(path: string, body: unknown): Promise<T>;
  delete<T = unknown>(path: string): Promise<T>;
};

const ORIGIN = "http://handbook.internal";

/** The module's routes with the app's person signed in, as `createApp` runs them. */
const app = new Hono<AppEnv>();
app.onError(errorResponse);
app.use("*", async (c, next) => {
  c.set("requestId", randomUUID());
  c.set("principal", APPS.get(c.req.raw)!.user);
  await next();
});
app.route("/", routes);

const APPS = new WeakMap<Request, AgentPrincipal>();

/** Answers a request to the module's routes (`/handbook/…`) as the AI app `agent`. */
export function fetchAsApp(agent: AgentPrincipal, request: Request): Promise<Response> {
  APPS.set(request, agent);
  markAppRequest(request, agent);
  return Promise.resolve(app.fetch(request));
}

/** A client for the module's routes on behalf of an AI app. */
export function apiClient(agent: AgentPrincipal): ApiClient {
  async function call<T>(
    method: string,
    path: string,
    options: { query?: Query; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(`/handbook${path}`, ORIGIN);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const headers = new Headers({ accept: "application/json" });
    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.body);
    }
    const response = await fetchAsApp(agent, new Request(url, { method, headers, body }));
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      const payload = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
      const error = payload.error as
        { code?: string; message?: string; fields?: Record<string, string> } | undefined;
      throw new ApiCallError(
        response.status,
        error?.code ?? "internal_error",
        error?.message ?? `The request failed (${response.status})`,
        error?.fields,
        payload,
      );
    }
    return data as T;
  }

  return {
    get: (path, query) => call("GET", path, { query }),
    post: (path, body) => call("POST", path, { body: body ?? {} }),
    put: (path, body) => call("PUT", path, { body }),
    patch: (path, body) => call("PATCH", path, { body }),
    delete: (path) => call("DELETE", path),
  };
}
