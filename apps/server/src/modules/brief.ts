import { Hono } from "hono";
import {
  AI_PROVIDER_LABELS,
  aiSettingsUpdateSchema,
  briefPreferencesSchema,
  type BriefSettings,
} from "@hub/shared/api/brief";
import type { CheckResult } from "@hub/shared/api/common";
import { z } from "zod";
import {
  aiClient,
  aiConfigured,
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
import { jsonBody, requireAdmin, requireUser } from "../http/middleware";
import { briefStateOf, preferencesOf, savePreferences } from "../brief/store";
import { startBrief } from "../brief/write";

const router = new Hono<AppEnv>();

/** A finished brief can be written again after this long. */
const REWRITE_AFTER_MS = 10 * 60_000;

const available = () => aiConfigured(getDb());

/** Today's morning brief. */
router.get("/brief", async (c) => {
  const principal = requireUser(c);
  return c.json(await briefStateOf(getDb(), principal, await available()));
});

/** Writes today's brief now, or again. */
router.post("/brief", async (c) => {
  const principal = requireUser(c);
  const db = getDb();
  if (!(await available())) throw conflict("No AI model is set up for the morning brief", "not_available");
  const state = await briefStateOf(db, principal, true);
  if (state.state === "off") throw conflict("The morning brief is turned off in My settings", "brief_off");
  if (state.state === "writing") return c.json(state);
  if (state.brief && Date.now() - Date.parse(state.brief.createdAt) < REWRITE_AFTER_MS) {
    throw conflict("The brief is only a few minutes old. Try again later.", "too_soon");
  }
  await startBrief(principal, { rewrite: true });
  return c.json(await briefStateOf(db, principal, true));
});

router.get("/brief/settings", async (c) => {
  const principal = requireUser(c);
  const body: BriefSettings = {
    available: await available(),
    preferences: await preferencesOf(getDb(), principal.id),
  };
  return c.json(body);
});

router.put("/brief/settings", async (c) => {
  const principal = requireUser(c);
  const preferences = await jsonBody(c, briefPreferencesSchema);
  await savePreferences(getDb(), principal.id, preferences);
  const body: BriefSettings = {
    available: await available(),
    preferences: await preferencesOf(getDb(), principal.id),
  };
  return c.json(body);
});

/** The installation's AI model (admins). The key is never returned. */
router.get("/ai", async (c) => {
  requireAdmin(c);
  return c.json(await aiSettings(getDb()));
});

router.put("/ai", async (c) => {
  const actor = requireAdmin(c);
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
  const actor = requireAdmin(c);
  const db = getDb();
  await removeAiSettings(db);
  await audit(db, actor, { action: "ai.removed", entityType: "ai", summary: "AI model removed" });
  return c.body(null, 204);
});

/** Sends the stored model a tiny request. */
router.post("/ai/check", async (c) => {
  requireAdmin(c);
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
