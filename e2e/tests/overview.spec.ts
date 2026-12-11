import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * The overview, ordered by time: under Today, "Needs you today" lists what
 * waits for the person across the Hub in one list, overdue first. "Coming
 * up" shows the next 7 days by day, with the tasks the person gave others.
 * Tasks due later than that are left for My tasks.
 */

/** A date (YYYY-MM-DD) some days from today, in the browser's time zone (playwright.config.ts). */
const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
    new Date(Date.now() + offset * 24 * 60 * 60_000),
  );

test("Needs you today lists an overdue task and a draft; Coming up the next days; My tasks the rest", async ({
  browser,
}) => {
  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Overview" })).toBeVisible();
  type Me = { id: string; teams: { id: string }[] };
  // The first sign-in reads the person's teams from the directory in the background.
  await expect.poll(async () => (await apiCall<Me>(oscar, "GET", "/me")).teams.length).toBeGreaterThan(0);
  const me = await apiCall<Me>(oscar, "GET", "/me");
  const project = await apiCall<{ number: number }>(oscar, "POST", "/projects", {
    name: "New chairs",
    status: "active",
    ownerId: me.id,
    memberIds: [],
  });
  const task = (title: string, dueDate: string, assigneeId = me.id) =>
    apiCall(oscar, "POST", `/projects/P-${project.number}/tasks`, { title, assigneeId, dueDate });
  await task("Order the new chairs", day(-3));
  await task("Plan the summer party", day(5));
  await task("Plan the spring retreat", day(12));
  const erin = await apiCall<{ items: { id: string; name: string }[] }>(oscar, "GET", "/people?q=Erin");
  await task("Book the band", day(2), erin.items[0]!.id);
  await apiCall(oscar, "POST", "/logbook/proposals", {
    title: "Standing desks for everyone",
    question: "Should everyone get a standing desk?",
    body: "Back pain is common.",
    proposalText: "We buy standing desks for everyone.",
    impact: "medium",
    reversibility: "two_way",
    deciderId: me.id,
    feedbackGiverIds: [],
    teamId: me.teams[0]!.id,
    objectionPeriodDays: 1,
  });

  await oscar.reload();
  const needsYou = oscar.getByRole("region", { name: "Needs you today" });
  const overdue = needsYou.getByRole("listitem").filter({ hasText: "Order the new chairs" });
  await expect(overdue).toContainText(/days overdue/);
  await expect(overdue).toContainText("Projects · T-");
  await expect(
    needsYou.getByRole("link", { name: "Finish and submit your draft: Standing desks for everyone" }),
  ).toBeVisible();
  await expect(needsYou.getByText("Plan the summer party")).toHaveCount(0);
  await expect(needsYou.getByText("Book the band")).toHaveCount(0);

  // Coming up: each day under its heading; what Erin owes Oscar shows as waiting for her.
  const comingUp = oscar.getByRole("region", { name: "Coming up" });
  const heading = (date: string) =>
    new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(`${date}T00:00:00Z`));
  await expect(comingUp.getByRole("region", { name: heading(day(5)) })).toContainText(
    "Plan the summer party",
  );
  await expect(comingUp.getByRole("region", { name: heading(day(2)) })).toContainText(
    /Book the band.*Waiting for Erin/,
  );
  await expect(comingUp.getByText("Plan the spring retreat")).toHaveCount(0);

  await needsYou.getByRole("link", { name: /more open tasks? on My tasks/ }).click();
  await expect(oscar.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await expect(oscar.getByText("Plan the spring retreat")).toBeVisible();
  await oscar.context().close();
});
