import { Hono, type Context } from "hono";
import {
  addendumInputSchema,
  impactInputSchema,
  logInputSchema,
  noteInputSchema,
  parseEntryRef,
  pickerQuerySchema,
  processSettingsSchema,
  tagInputSchema,
  tagUpdateSchema,
  timelineQuerySchema,
} from "@hub/shared/api/logbook";
import {
  addParticipantSchema,
  answerSchema,
  changeDeciderSchema,
  changeReversibilitySchema,
  extendSchema,
  goSchema,
  proposalDraftSchema,
  publishSchema,
  rejectSchema,
  removeParticipantSchema,
  replaceConsentGiverSchema,
  resolveSchema,
  responseSchema,
  submitSchema,
  versionSchema,
  withdrawSchema,
  type EntryDetail,
} from "@hub/shared/api/proposals";
import type { UserPrincipal } from "../../auth/principal";
import { audit } from "../../core/audit";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { forbidden, notFound } from "../../http/errors";
import { idParam, jsonBody, queryOf, requireAdmin, requireUser } from "../../http/middleware";
import { addAddendum, changeImpact, createNote, editNote, logDecision } from "./entries";
import * as proposals from "./process";
import {
  findEntry,
  getDraftValues,
  getEntryDetail,
  getEntryHistory,
  getNoteValues,
  getOptions,
  listImportantDecisions,
  listTagsWithUsage,
  listTimeline,
  searchEntriesForPicker,
} from "./queries";
import type { Actor } from "./rules";
import { getProcessSettings, proposalDefaults, putProcessSettings } from "./settings";
import { createTag, updateTag } from "./tags";
import { getMyTasks, getProposalView } from "./view";

/*
 * The Logbook's API under /api/v1/logbook. Everyone with access reads and
 * writes; the rules in rules.ts decide who may do what on a proposal. Tags
 * and the process settings are for admins.
 */

const router = new Hono<AppEnv>();

const actorOf = (principal: UserPrincipal): Actor => ({
  personId: principal.id,
  isAdmin: principal.role === "admin",
});

/** The entry of a `:ref` parameter (LB-12 or 12); drafts only for their author. */
async function entryOf(c: Context<AppEnv>, principal: UserPrincipal) {
  const number = parseEntryRef(c.req.param("ref") ?? "");
  const row = number ? await findEntry(getDb(), number, principal.id) : undefined;
  if (!row) throw notFound("This entry does not exist");
  return row;
}

router.get("/logbook/options", async (c) => {
  const principal = requireUser(c);
  return c.json(await getOptions(getDb(), actorOf(principal)));
});

router.get("/logbook/timeline", async (c) => {
  requireUser(c);
  return c.json(await listTimeline(getDb(), queryOf(c, timelineQuerySchema)));
});

/** The overview card: Large decisions of the last two weeks. */
router.get("/logbook/important", async (c) => {
  requireUser(c);
  return c.json(await listImportantDecisions(getDb()));
});

router.get("/logbook/tasks", async (c) => {
  const principal = requireUser(c);
  return c.json({ items: await getMyTasks(getDb(), principal.id) });
});

router.get("/logbook/picker", async (c) => {
  requireUser(c);
  const query = queryOf(c, pickerQuerySchema);
  const items = await searchEntriesForPicker(getDb(), {
    q: query.q,
    supersedable: query.supersedable === "true",
    excludeId: query.exclude,
  });
  return c.json({ items });
});

router.get("/logbook/proposal-defaults", async (c) => {
  requireUser(c);
  return c.json(await proposalDefaults(getDb()));
});

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

router.get("/logbook/entries/:ref", async (c) => {
  const principal = requireUser(c);
  const actor = actorOf(principal);
  const row = await entryOf(c, principal);
  const db = getDb();
  const [base, proposal] = await Promise.all([
    getEntryDetail(db, row, actor),
    row.isProposal ? getProposalView(db, row.entry.id, actor) : Promise.resolve(undefined),
  ]);
  const body: EntryDetail = { ...base, proposal: proposal ?? null };
  return c.json(body);
});

router.get("/logbook/entries/:ref/history", async (c) => {
  const principal = requireUser(c);
  const row = await entryOf(c, principal);
  return c.json(await getEntryHistory(getDb(), row.entry.id));
});

/** The saved values of the signed-in person's update or learning, for its edit form. */
router.get("/logbook/entries/:ref/note", async (c) => {
  const principal = requireUser(c);
  const row = await entryOf(c, principal);
  if (row.entry.authorId !== principal.id) throw forbidden("Only the author can edit this entry");
  const values = await getNoteValues(getDb(), row.entry.id);
  if (!values || row.entry.status !== "published") throw notFound("This update or learning does not exist");
  return c.json(values);
});

/** The saved values of the signed-in person's draft, for its edit form. */
router.get("/logbook/entries/:ref/draft", async (c) => {
  const principal = requireUser(c);
  const row = await entryOf(c, principal);
  const values =
    row.isProposal && row.entry.status === "draft" ? await getDraftValues(getDb(), row.entry.id) : undefined;
  if (!values) throw notFound("This draft does not exist");
  return c.json(values);
});

/** Logs an update, a learning or a decision made elsewhere. */
router.post("/logbook/entries", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, logInputSchema);
  const actor = actorOf(principal);
  const created =
    input.type === "decision"
      ? await logDecision(getDb(), actor, input)
      : await createNote(getDb(), actor, input);
  return c.json(created, 201);
});

router.put("/logbook/entries/:id/note", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, noteInputSchema);
  const revision = await editNote(getDb(), actorOf(principal), idParam(c), input);
  return c.json({ revision: revision ?? null });
});

router.put("/logbook/entries/:id/impact", async (c) => {
  const principal = requireUser(c);
  const { impact } = await jsonBody(c, impactInputSchema);
  await changeImpact(getDb(), actorOf(principal), idParam(c), impact);
  return c.body(null, 204);
});

router.post("/logbook/entries/:id/addenda", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, addendumInputSchema);
  return c.json(await addAddendum(getDb(), actorOf(principal), idParam(c), input), 201);
});

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

router.post("/logbook/proposals", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, proposalDraftSchema);
  return c.json(await proposals.saveDraft(getDb(), actorOf(principal), input), 201);
});

router.put("/logbook/proposals/:id", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, proposalDraftSchema);
  return c.json(await proposals.saveDraft(getDb(), actorOf(principal), input, idParam(c)));
});

router.delete("/logbook/proposals/:id", async (c) => {
  const principal = requireUser(c);
  await proposals.discardDraft(getDb(), actorOf(principal), idParam(c));
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/submit", async (c) => {
  const principal = requireUser(c);
  await jsonBody(c, submitSchema);
  await proposals.submitProposal(getDb(), actorOf(principal), idParam(c));
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/versions", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, versionSchema);
  const version = await proposals.addVersion(getDb(), actorOf(principal), idParam(c), input);
  return c.json({ version }, 201);
});

router.post("/logbook/proposals/:id/responses", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, responseSchema);
  return c.json(await proposals.postResponse(getDb(), actorOf(principal), idParam(c), input), 201);
});

router.post("/logbook/proposals/:id/answers", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, answerSchema);
  await proposals.answerQuestion(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/go", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, goSchema);
  await proposals.giveGo(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.delete("/logbook/proposals/:id/go", async (c) => {
  const principal = requireUser(c);
  await proposals.withdrawGo(getDb(), actorOf(principal), idParam(c));
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/objections/:responseId/resolve", async (c) => {
  const principal = requireUser(c);
  const { note } = await jsonBody(c, resolveSchema);
  await proposals.resolveObjection(getDb(), actorOf(principal), idParam(c), {
    responseId: idParam(c, "responseId"),
    note,
  });
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/objection-round", async (c) => {
  const principal = requireUser(c);
  const objectionDeadline = await proposals.startObjectionRound(getDb(), actorOf(principal), idParam(c));
  return c.json({ objectionDeadline });
});

router.post("/logbook/proposals/:id/deadline", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, extendSchema);
  await proposals.extendDeadline(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/reversibility", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, changeReversibilitySchema);
  await proposals.changeReversibility(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/participants", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, addParticipantSchema);
  await proposals.addParticipant(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/participants/remove", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, removeParticipantSchema);
  await proposals.removeParticipant(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/participants/replace", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, replaceConsentGiverSchema);
  await proposals.replaceConsentGiver(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/decider", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, changeDeciderSchema);
  await proposals.changeDecider(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/publish", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, publishSchema);
  await proposals.publishDecision(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/reject", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, rejectSchema);
  await proposals.rejectProposal(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

router.post("/logbook/proposals/:id/withdraw", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, withdrawSchema);
  await proposals.withdrawProposal(getDb(), actorOf(principal), idParam(c), input);
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

router.get("/logbook/admin/tags", async (c) => {
  requireAdmin(c);
  return c.json(await listTagsWithUsage(getDb()));
});

router.post("/logbook/admin/tags", async (c) => {
  const principal = requireAdmin(c);
  const { name } = await jsonBody(c, tagInputSchema);
  return c.json(await createTag(getDb(), principal, name), 201);
});

router.patch("/logbook/admin/tags/:id", async (c) => {
  const principal = requireAdmin(c);
  const input = await jsonBody(c, tagUpdateSchema);
  await updateTag(getDb(), principal, idParam(c), input);
  return c.body(null, 204);
});

router.get("/logbook/admin/settings", async (c) => {
  requireAdmin(c);
  return c.json(await getProcessSettings(getDb()));
});

router.put("/logbook/admin/settings", async (c) => {
  const principal = requireAdmin(c);
  const input = await jsonBody(c, processSettingsSchema);
  const db = getDb();
  await db.transaction(async (tx) => {
    await putProcessSettings(tx, input);
    const { two_way, one_way } = input.periods;
    await audit(tx, principal, {
      action: "logbook.settings_updated",
      entityType: "setting",
      entityId: "logbook.process",
      summary: `Logbook periods: two-way ${two_way.feedback}/${two_way.objection}, one-way ${one_way.feedback}/${one_way.objection} working days; time zone ${input.timeZone}`,
    });
  });
  return c.json(await getProcessSettings(db));
});

export default router;
