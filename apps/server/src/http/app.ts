import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { ZodError } from "zod";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./env";
import { AppError, zodFieldErrors } from "./errors";
import { authenticate, requestId, requestLog, sameOrigin } from "./middleware";
import { webApp } from "./static";
import { auth } from "../auth/auth";
import { CLIENT_IP_HEADER, clientIp } from "./client-ip";
import { MODULES } from "../modules";
import health from "./health";
import { logger } from "../logger";
import { getDb } from "../db/client";
import { endSessions, LogoutTokenError, verifyLogoutToken } from "../auth/backchannel";
import { errorReportingSources, tracingMiddleware } from "../error-reporting";
import { moduleGate } from "./module-gate";
import { hookRoutes } from "./hooks";
import { oauthRoutes } from "../agents/oauth/routes";
import { mcpRoutes } from "../agents/mcp/routes";
import { knowledgeApiRoutes } from "../agents/knowledge-api";

export function createApp() {
  const app = new Hono<AppEnv>();
  const tracing = tracingMiddleware(app);
  if (tracing) app.use("*", tracing);
  app.use("*", requestId, requestLog);
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'", ...errorReportingSources()],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
      },
      referrerPolicy: "strict-origin-when-cross-origin",
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json(
        { error: { code: error.code, message: error.message, fields: error.fields } },
        error.status,
      );
    }
    if (error instanceof ZodError) {
      return c.json(
        {
          error: {
            code: "validation_error",
            message: "Check the highlighted fields",
            fields: zodFieldErrors(error),
          },
        },
        422,
      );
    }
    if (error instanceof HTTPException) {
      return c.json(
        {
          error: { code: error.status === 413 ? "payload_too_large" : "bad_request", message: error.message },
        },
        error.status,
      );
    }
    logger.error(
      { err: error, requestId: c.get("requestId"), route: `${c.req.method} ${c.req.routePath}` },
      "unhandled error",
    );
    return c.json({ error: { code: "internal_error", message: "Something went wrong. Try again." } }, 500);
  });

  app.route("/", health);

  // API responses can contain session or personal data, including on redirects and errors.
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("cache-control", "private, no-store");
  });

  const jsonLimit = bodyLimit({ maxSize: 512 * 1024 });
  const authHandler: MiddlewareHandler<AppEnv> = async (c) => {
    // Replace any client-supplied value with the address the app trusts.
    const headers = new Headers(c.req.raw.headers);
    headers.set(CLIENT_IP_HEADER, clientIp(c) ?? "unknown");
    const body = c.req.method === "GET" ? undefined : c.req.raw.body;
    try {
      return await auth().handler(
        new Request(c.req.raw.url, {
          method: c.req.method,
          headers,
          body,
          duplex: "half",
          signal: c.req.raw.signal,
        } as RequestInit),
      );
    } catch {
      // Auth failures can contain credentials or provider responses.
      logger.error(
        { requestId: c.get("requestId"), route: c.req.routePath },
        "authentication request failed",
      );
      throw new AppError(500, "internal_error", "Something went wrong. Try again.");
    }
  };
  // Only expose the session flow. Better Auth also has account management and
  // provider-token endpoints that the Hub does not use.
  app.on(["GET", "POST"], "/api/auth/callback/oidc", jsonLimit, authHandler);
  app.post("/api/auth/sign-in/social", jsonLimit, authHandler);
  app.post("/api/auth/sign-out", jsonLimit, authHandler);

  // The provider ends sessions server to server (no browser, no origin).
  app.post("/api/auth/backchannel-logout", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const token = form.logout_token;
    if (typeof token !== "string" || !token) {
      return c.json({ error: "invalid_request", error_description: "logout_token is missing" }, 400);
    }
    try {
      const ended = await endSessions(getDb(), await verifyLogoutToken(token));
      logger.info({ sessions: ended }, "sessions ended by the provider");
      return c.body(null, 200);
    } catch (error) {
      if (!(error instanceof LogoutTokenError)) throw error;
      logger.warn({ reason: error.message }, "logout token rejected");
      return c.json({ error: "invalid_request", error_description: error.message }, 400);
    }
  });

  // Bots search with a service token: server to server, no cookies, so
  // before the same-origin API (its routes end the request here).
  app.route("/api/v1/knowledge", knowledgeApiRoutes());
  // Other apps deliver to modules server to server (signed, no cookies), so
  // before the same-origin API too.
  app.route("/api/v1/hooks", hookRoutes(MODULES));

  const api = new Hono<AppEnv>();
  api.use("*", sameOrigin, jsonLimit, authenticate, moduleGate(MODULES, "/api/v1"));
  for (const module of MODULES) if (module.api) api.route("/", module.api);
  app.route("/api/v1", api);
  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));

  // AI apps (Claude, Le Chat, ChatGPT): their sign-in (OAuth) and the MCP
  // endpoint. Bearer tokens, no cookies, so outside the same-origin API.
  app.route("/", oauthRoutes());
  app.route("/mcp", mcpRoutes(MODULES));

  app.route("/", webApp());
  return app;
}
