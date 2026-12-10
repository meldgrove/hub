import {
  DEFAULT_PERIODS,
  MINIMUM_PERIODS,
  processSettingsSchema,
  type ProcessSettings,
} from "@hub/shared/api/logbook";
import type { ProposalDefaults } from "@hub/shared/api/proposals";
import type { DbOrTx } from "../../db/client";
import { getSetting, putSetting } from "../../core/settings";
import { dateIn, processTimeZone } from "./calendar";
import { defaultFeedbackDeadline, minimumFeedbackDeadline, type Reversibility } from "./rules";

const KEY = "logbook.process";

/** The default periods and the deadline time zone, as admins set them (or the defaults). */
export async function getProcessSettings(db: DbOrTx): Promise<ProcessSettings> {
  const parsed = processSettingsSchema.safeParse(await getSetting(db, KEY));
  return parsed.success ? parsed.data : { periods: DEFAULT_PERIODS, timeZone: processTimeZone() };
}

export async function putProcessSettings(db: DbOrTx, settings: ProcessSettings) {
  await putSetting(db, KEY, settings);
}

/** Today in the deadline time zone. */
export async function processToday(db: DbOrTx, now = new Date()): Promise<string> {
  return dateIn(now, (await getProcessSettings(db)).timeZone);
}

/** Default and earliest deadlines for two-way and one-way proposals submitted today. */
export async function proposalDefaults(db: DbOrTx, now = new Date()): Promise<ProposalDefaults> {
  const { periods, timeZone } = await getProcessSettings(db);
  const today = dateIn(now, timeZone);
  const of = (type: Reversibility) => ({
    feedbackDeadline: defaultFeedbackDeadline(type, periods, today),
    minimumFeedbackDeadline: minimumFeedbackDeadline(type, today),
    objectionPeriodDays: Math.max(periods[type].objection, MINIMUM_PERIODS[type].objection),
    minimumObjectionPeriodDays: MINIMUM_PERIODS[type].objection,
  });
  return { two_way: of("two_way"), one_way: of("one_way"), timeZone };
}
