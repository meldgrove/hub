import { Hono } from "hono";
import { briefPreferencesUpdateSchema, type BriefSettings } from "@hub/shared/api/brief";
import { aiConfigured } from "../../ai";
import { activeModules } from "../../core/modules";
import { accountSourceStates } from "../connections";
import { getDb } from "../../db/client";
import { conflict } from "../../http/errors";
import type { AppEnv } from "../../http/env";
import { jsonBody, requireUser } from "../../http/middleware";
import { briefStateOf, needsSetup, preferencesOf, savePreferences } from "./store";
import { startBrief } from "./write";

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
  if (state.state === "no_sources") throw conflict("Choose a source in My settings", "no_sources");
  if (state.state === "writing") return c.json(state);
  if (state.brief && Date.now() - Date.parse(state.brief.createdAt) < REWRITE_AFTER_MS) {
    throw conflict("The brief is only a few minutes old. Try again later.", "too_soon");
  }
  await startBrief(principal, { rewrite: true });
  return c.json(await briefStateOf(db, principal, true));
});

async function settingsFor(userId: string): Promise<BriefSettings> {
  const db = getDb();
  const preferences = await preferencesOf(db, userId);
  const active = await activeModules(db);
  return {
    available: await available(),
    preferences,
    needsSetup: await needsSetup(db, userId, preferences),
    sourceStates: {
      ...(active.has("connections")
        ? await accountSourceStates(userId)
        : ({ calendar: "unavailable", gmail: "unavailable", notion: "unavailable" } as const)),
      logbook: active.has("logbook") ? "ok" : "unavailable",
      handbook: active.has("handbook") ? "ok" : "unavailable",
    },
  };
}

router.get("/brief/settings", async (c) => {
  const principal = requireUser(c);
  return c.json(await settingsFor(principal.id));
});

router.put("/brief/settings", async (c) => {
  const principal = requireUser(c);
  const preferences = await jsonBody(c, briefPreferencesUpdateSchema);
  await savePreferences(getDb(), principal.id, preferences);
  return c.json(await settingsFor(principal.id));
});

export default router;
