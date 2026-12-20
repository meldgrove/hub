import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./env";
import { config } from "../config";
import { AppError } from "./errors";
import { errorResponse } from "./error-response";
import { authenticate, requestId, requestLog, requireUser, sameOrigin } from "./middleware";
import { webApp } from "./static";
import { auth } from "../auth/auth";
import { nativeLogout } from "../auth/native-logout";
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
        formAction: config().iamSessions ? ["'self'", config().OIDC_ISSUER] : ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
      },
      referrerPolicy: "strict-origin-when-cross-origin",
      crossOriginEmbedderPolicy: false,
      // HTTPS only for the Hub's own host name, for 180 days, chosen on purpose. Not
      // "includeSubDomains" (the framework's default): the Hub must not decide for other
      // services below its host name, which browsers would then refuse over plain HTTP.
      strictTransportSecurity: "max-age=15552000",
      // Least privilege for browser features (Permissions-Policy): the Hub uses none of
      // these, so a script that got into a page cannot ask for the camera, the microphone,
      // the location or a device. Take a feature off this list when the Hub starts using it.
      permissionsPolicy: {
        camera: [],
        microphone: [],
        geolocation: [],
        displayCapture: [],
        payment: [],
        usb: [],
        bluetooth: [],
        serial: [],
        hid: [],
        midi: [],
        accelerometer: [],
        gyroscope: [],
        magnetometer: [],
      },
    }),
  );

  app.onError(errorResponse);

  app.route("/", health);

  // API responses can contain session or personal data, including on redirects and errors.
  // A route may let the browser keep its answer and ask again (private, no-cache: the
  // Handbook's images from GitHub); nothing under /api is ever kept by shared caches.
  app.use("/api/*", async (c, next) => {
    await next();
    if (c.res.headers.get("cache-control") !== "private, no-cache") {
      c.header("cache-control", "private, no-store");
    }
  });

  const jsonLimit = bodyLimit({ maxSize: 512 * 1024 });
  // Uploads (multipart, the Handbook's files) up to MAX_UPLOAD_MB, with room for the form around the file.
  const uploadLimit = bodyLimit({ maxSize: (config().MAX_UPLOAD_MB + 1) * 1024 * 1024 });
  const apiLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!c.req.header("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
      return jsonLimit(c, next);
    }
    // Only signed-in people upload. Checked before the limit, which keeps a body without a
    // Content-Length in memory to count it: anyone could fill the server's memory otherwise.
    requireUser(c);
    return uploadLimit(c, next);
  };
  const authHandler: MiddlewareHandler<AppEnv> = async (c) => {
    // Replace any client-supplied value with the address the app trusts.
    const headers = new Headers(c.req.raw.headers);
    headers.set(CLIENT_IP_HEADER, clientIp(c) ?? "unknown");
    const body = c.req.method === "GET" ? undefined : c.req.raw.body;
    try {
      return await auth(c.req.path === "/api/auth/sign-in/social").handler(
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
  if (config().iamSessions) app.post("/api/auth/sign-out", jsonLimit, sameOrigin, nativeLogout, authHandler);
  else app.post("/api/auth/sign-out", jsonLimit, authHandler);

  // The provider ends sessions server to server (no browser, no origin).
  app.post("/api/auth/backchannel-logout", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    const bundled = config().IAM_BUNDLED;
    if (bundled && c.req.header("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
      return c.json({ error: "invalid_request" }, 400);
    const form = await c.req.parseBody({ all: bundled }).catch(() => ({}) as Record<string, unknown>);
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
  api.use("*", sameOrigin, authenticate, apiLimit, moduleGate(MODULES, "/api/v1"));
  for (const module of MODULES) if (module.api) api.route("/", module.api);
  app.route("/api/v1", api);
  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));

  // AI apps (Claude, Le Chat, ChatGPT): their sign-in (OAuth) and the MCP
  // endpoint. Bearer tokens, no cookies, so outside the same-origin API.
  app.route("/", oauthRoutes());
  app.route("/mcp", mcpRoutes(MODULES));

  // Old bookmarks carry no data forward. API clients get the normal 404 above.
  app.get("/projects", (c) => c.redirect("/tasks"));
  app.get("/projects/*", (c) => c.redirect("/tasks"));
  app.route("/", webApp());
  return app;
}
