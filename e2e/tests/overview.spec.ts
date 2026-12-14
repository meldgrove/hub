import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

test("The overview and My tasks keep Logbook requests without a task provider", async ({ browser }) => {
  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Overview" })).toBeVisible();
  type Me = { id: string; teams: { id: string }[] };
  // The first sign-in reads the person's teams from the directory in the background.
  await expect.poll(async () => (await apiCall<Me>(oscar, "GET", "/me")).teams.length).toBeGreaterThan(0);
  const me = await apiCall<Me>(oscar, "GET", "/me");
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
  await expect(
    needsYou.getByRole("link", { name: "Finish and submit your draft: Standing desks for everyone" }),
  ).toBeVisible();
  await expect(sidebar(oscar).getByRole("link", { name: "Projects" })).toHaveCount(0);
  await oscar.goto("/projects/inbox");
  await expect(oscar).toHaveURL(/\/tasks$/);
  await expect(oscar.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await expect(oscar.getByText("Standing desks for everyone", { exact: false }).first()).toBeVisible();
  await oscar.context().close();
});

test("Calm mode follows the person across Hub and reloads without the private reminder", async ({
  browser,
}) => {
  const page = await signIn(browser, "ada");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Calm mode").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute("data-state", "collapsed");
  await button("Calm mode options").click();
  const reminder = page.getByRole("textbox", { name: /One thing to focus on/ });
  await reminder.pressSequentially("Check the draft");
  await button("25 min").click();
  const timer = button("End calm mode").getByText(/^Calm until /);
  await expect(timer).toBeVisible();
  const end = await timer.innerText();
  await page.getByRole("link", { name: "Open the administration" }).click();
  await expect(page.getByRole("link", { name: "Back to Hub" })).toBeVisible();
  await expect(page.getByText("Check the draft")).toBeVisible();
  await page.reload();
  await expect(timer).toHaveText(end);
  await expect(page.getByText("Check the draft")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to Hub" }).click();
  await button("Show or hide the sidebar").click();
  await sidebar(page).getByRole("link", { name: "My tasks" }).click();
  await expect(button("Show everything")).toBeVisible();
  await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute("data-state", "collapsed");
  await page.keyboard.press("c");
  await expect(button("Calm mode")).toBeVisible();
  await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute("data-state", "expanded");
  await page.context().close();
});
