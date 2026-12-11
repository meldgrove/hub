import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * The overview, ordered by time: under Today, "Needs you today" lists what
 * waits for the person across the Hub in one list, overdue first. Tasks
 * due later are left for My tasks.
 */

/** A date (YYYY-MM-DD) some days from today, in the browser's time zone (playwright.config.ts). */
const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
    new Date(Date.now() + offset * 24 * 60 * 60_000),
  );

test("Needs you today lists an overdue task and a draft, and leaves later tasks for My tasks", async ({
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
  const task = (title: string, dueDate: string) =>
    apiCall(oscar, "POST", `/projects/P-${project.number}/tasks`, { title, assigneeId: me.id, dueDate });
  await task("Order the new chairs", day(-3));
  await task("Plan the summer party", day(5));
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
  await needsYou.getByRole("link", { name: /more open tasks? on My tasks/ }).click();
  await expect(oscar.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await expect(oscar.getByText("Plan the summer party")).toBeVisible();
  await oscar.context().close();
});
