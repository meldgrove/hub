import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { logger } from "../logger";
import type { AppEnv } from "./env";
import { AppError, databaseErrorCode, zodFieldErrors } from "./errors";

/**
 * Unique violations, serialization failures and deadlocks: the request ran
 * into a change another request made at the same time.
 */
const CONCURRENT_CHANGE_CODES = new Set(["23505", "40001", "40P01"]);

/**
 * The answer to an error a route threw: `{ error: { code, message, fields } }`
 * (plus an AppError's `extra`). Unknown errors are logged and answer 500.
 */
export function errorResponse(error: Error, c: Context<AppEnv>) {
  if (error instanceof AppError) {
    if (error.status === 429 && typeof error.extra?.retryAfter === "number") {
      c.header("retry-after", String(error.extra.retryAfter));
    }
    return c.json(
      { ...error.extra, error: { code: error.code, message: error.message, fields: error.fields } },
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
  const code = databaseErrorCode(error);
  if (code && CONCURRENT_CHANGE_CODES.has(code)) {
    // The database's message names constraints and values, so the answer leaves it out.
    logger.warn(
      { err: error, requestId: c.get("requestId"), route: `${c.req.method} ${c.req.routePath}`, code },
      "request ran into a concurrent change",
    );
    return c.json(
      {
        error: {
          code: "concurrent_change",
          message: "Someone else changed this at the same time. Try again.",
        },
      },
      409,
    );
  }
  logger.error(
    { err: error, requestId: c.get("requestId"), route: `${c.req.method} ${c.req.routePath}` },
    "unhandled error",
  );
  return c.json({ error: { code: "internal_error", message: "Something went wrong. Try again." } }, 500);
}
