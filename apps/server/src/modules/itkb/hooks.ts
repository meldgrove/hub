import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { itkbDeliverySchema, type ItkbReceipt } from "@hub/shared/api/itkb";
import { config } from "../../config";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { AppError, unauthorized } from "../../http/errors";
import { logger } from "../../logger";
import { keepOnly, receivePage } from "./pages";

/*
 * The site's webhook, `POST /api/v1/hooks/itkb` (`docs/it-knowledge-base.md`).
 * It signs `<timestamp>.<raw body>` with HMAC-SHA256 and ITKB_WEBHOOK_SECRET
 * (headers `itkb-timestamp`, `itkb-signature: sha256=<hex>`), as it does for
 * Connector. The Hub checks the signature against the raw body before
 * reading it, in constant time, and refuses timestamps more than five
 * minutes off. Each delivery carries a whole page, so repeats and retries
 * replace it with the same content.
 */

const MAX_SKEW_SECONDS = 300;

export function signatureOf(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export function validSignature(input: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  body: string;
  now?: number;
}): boolean {
  if (!input.timestamp || !input.signature || !/^\d{1,12}$/.test(input.timestamp)) return false;
  const now = input.now ?? Date.now() / 1000;
  if (Math.abs(now - Number(input.timestamp)) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(signatureOf(input.secret, input.timestamp, input.body));
  const received = Buffer.from(input.signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const pages = (count: number) => (count === 1 ? "1 page" : `${count} pages`);

export function itkbHooks() {
  const hooks = new Hono<AppEnv>();

  hooks.post("/", bodyLimit({ maxSize: 2 * 1024 * 1024 }), async (c) => {
    const secret = config().ITKB_WEBHOOK_SECRET;
    if (!secret) {
      throw new AppError(503, "not_set_up", "The Hub has no ITKB_WEBHOOK_SECRET yet");
    }
    const body = await c.req.text();
    const signed = validSignature({
      secret,
      timestamp: c.req.header("itkb-timestamp"),
      signature: c.req.header("itkb-signature"),
      body,
    });
    if (!signed) {
      logger.warn("IT knowledge base delivery refused: bad signature or old timestamp");
      throw unauthorized("Invalid signature");
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new AppError(400, "bad_request", "The body is not JSON");
    }
    const delivery = itkbDeliverySchema.safeParse(json);
    if (!delivery.success) {
      throw new AppError(400, "bad_request", "Not a delivery of the IT knowledge base");
    }

    const db = getDb();
    let message: string;
    if (delivery.data.event === "export.completed") {
      const removed = await keepOnly(db, delivery.data.page_ids);
      logger.info(
        { pages: delivery.data.page_ids.length, removed, version: delivery.data.source_version ?? null },
        "IT knowledge base export received",
      );
      message = removed > 0 ? `Removed ${pages(removed)}` : "Nothing to remove";
    } else {
      const kept = await receivePage(db, delivery.data.page, delivery.data.chunks);
      message = kept ? "Stored" : "Left out: not for everyone or not meant for answers";
    }
    const receipt: ItkbReceipt = { ok: true, message };
    return c.json(receipt);
  });

  return hooks;
}
