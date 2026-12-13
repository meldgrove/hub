import { Hono } from "hono";
import { AI_PROVIDER_LABELS, aiSettingsUpdateSchema } from "@hub/shared/api/brief";
import type { CheckResult } from "@hub/shared/api/common";
import { z } from "zod";
import {
  aiClient,
  aiConnection,
  aiSettings,
  AiError,
  generateJson,
  removeAiSettings,
  saveAiSettings,
} from "../ai";
import { audit } from "../core/audit";
import { getDb } from "../db/client";
import { conflict } from "../http/errors";
import type { AppEnv } from "../http/env";
import { jsonBody, requireSuperadmin } from "../http/middleware";

/** The installation's AI model, for every module that writes with it (now the morning brief). */
const router = new Hono<AppEnv>();

/** The installation's AI model (superadmins). The key is never returned. */
router.get("/ai", async (c) => {
  requireSuperadmin(c);
  return c.json(await aiSettings(getDb()));
});

router.put("/ai", async (c) => {
  const actor = requireSuperadmin(c);
  const input = await jsonBody(c, aiSettingsUpdateSchema);
  const db = getDb();
  await saveAiSettings(db, input);
  await audit(db, actor, {
    action: "ai.updated",
    entityType: "ai",
    summary: `AI model: ${AI_PROVIDER_LABELS[input.kind]}, ${input.model}${input.apiKey ? " (new key)" : ""}`,
  });
  return c.json(await aiSettings(db));
});

router.delete("/ai", async (c) => {
  const actor = requireSuperadmin(c);
  const db = getDb();
  await removeAiSettings(db);
  await audit(db, actor, { action: "ai.removed", entityType: "ai", summary: "AI model removed" });
  return c.body(null, 204);
});

/** Sends the stored model a tiny request. */
router.post("/ai/check", async (c) => {
  requireSuperadmin(c);
  const connection = await aiConnection(getDb());
  if (!connection) throw conflict("No AI model is set up", "not_available");
  const started = Date.now();
  let result: CheckResult;
  try {
    await generateJson(
      aiClient(connection),
      {
        model: connection.model,
        system: "Reply with only a JSON object.",
        prompt: 'Reply with {"ok": true}.',
        schemaName: "check",
        jsonSchema: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
          additionalProperties: false,
        },
      },
      z.object({ ok: z.boolean() }),
    );
    result = { ok: true, message: `${connection.model} answered`, latencyMs: Date.now() - started };
  } catch (error) {
    result = {
      ok: false,
      message: error instanceof AiError ? error.message : "The model could not be reached",
      latencyMs: Date.now() - started,
    };
  }
  return c.json(result);
});

export default router;
