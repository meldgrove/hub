import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { GitHookReceipt } from "@hub/shared/api/handbook/git";
import { config } from "../../../config";
import { getDb } from "../../../db/client";
import type { AppEnv } from "../../../http/env";
import { AppError, unauthorized } from "../../../http/errors";
import { logger } from "../../../logger";
import { requestSyncOfRepository } from "./source";

/*
 * The GitHub App's webhook, `POST /api/v1/hooks/handbook/github`
 * (docs/handbook.md, "Spaces from GitHub"). GitHub signs the raw body with
 * HMAC-SHA256 and GITHUB_WEBHOOK_SECRET (`X-Hub-Signature-256: sha256=<hex>`);
 * the Hub checks it in constant time before it reads the body. A push to a
 * repository's default branch asks for a sync of its spaces; the worker
 * runs it within a minute, so the answer comes at once.
 */

const MAX_BODY_BYTES = 5 * 1024 * 1024;

export function signatureOf(secret: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function validSignature(secret: string, signature: string | undefined, body: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(signatureOf(secret, body));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const pushSchema = z.object({
  ref: z.string(),
  repository: z.object({ full_name: z.string().min(1).max(200), default_branch: z.string().min(1).max(255) }),
});

/** The JSON of a delivery: sent as JSON, or as a form with a `payload` field. */
function payloadOf(body: string, contentType: string | undefined): unknown {
  const text = contentType?.includes("application/x-www-form-urlencoded")
    ? (new URLSearchParams(body).get("payload") ?? "")
    : body;
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, "bad_request", "The body is not JSON");
  }
}

const spaces = (count: number) => (count === 1 ? "1 space" : `${count} spaces`);

export function gitHooks() {
  const hooks = new Hono<AppEnv>();

  hooks.post("/github", bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const secret = config().GITHUB_WEBHOOK_SECRET;
    if (!secret) throw new AppError(503, "not_set_up", "The Hub has no GITHUB_WEBHOOK_SECRET yet");
    const body = await c.req.text();
    if (!validSignature(secret, c.req.header("x-hub-signature-256"), body)) {
      logger.warn("GitHub delivery refused: bad signature");
      throw unauthorized("Invalid signature");
    }
    const event = c.req.header("x-github-event") ?? "";
    let receipt: GitHookReceipt;
    if (event === "ping") {
      receipt = { ok: true, message: "The Hub receives this GitHub App's deliveries" };
      return c.json(receipt);
    }
    if (event !== "push") {
      receipt = { ok: true, message: `The Hub does not use ${event ? `“${event}”` : "these"} events` };
      return c.json(receipt, 202);
    }
    const push = pushSchema.safeParse(payloadOf(body, c.req.header("content-type")));
    if (!push.success) throw new AppError(400, "bad_request", "Not a push of GitHub");
    const { ref, repository } = push.data;
    if (ref !== `refs/heads/${repository.default_branch}`) {
      receipt = { ok: true, message: "Not the default branch: nothing to sync" };
      return c.json(receipt, 202);
    }
    const count = await requestSyncOfRepository(getDb(), repository.full_name);
    logger.info({ spaces: count }, "GitHub push received");
    receipt = {
      ok: true,
      message: count > 0 ? `Sync requested for ${spaces(count)}` : "No space comes from this repository",
    };
    return c.json(receipt);
  });

  return hooks;
}
