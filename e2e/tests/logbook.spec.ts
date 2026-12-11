import { expect, test, type Page } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * A proposal through the consent process: Oscar proposes and asks Fiona for
 * feedback; Fiona gives feedback and her Go, Ada objects; Oscar decides with
 * an explanation of the objection. The decision shows on the timeline and,
 * being large, on the overview.
 */

/*
 * Each attempt proposes under its own title: a retry runs against the same
 * database and must not find the proposal of an attempt that failed.
 */
const TITLE = `Move the weekly planning to Tuesdays (run ${Date.now().toString(36)})`;

async function confirmPersonalData(page: Page) {
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /contains no personal data/ })
    .check();
}

test("a proposal is decided through the consent process", async ({ browser }) => {
  // People and teams come from the directory.
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Logbook", exact: true })).toBeVisible();
  await apiCall(ada, "POST", "/directory/sync");

  const oscar = await signIn(browser, "oscar");
  await sidebar(oscar).getByRole("link", { name: "Logbook", exact: true }).click();
  await expect(oscar.getByRole("heading", { name: "Logbook", level: 1 })).toBeVisible();
  await oscar.getByRole("link", { name: "New proposal" }).click();

  await oscar.getByLabel("Title", { exact: true }).fill(TITLE);
  await oscar.getByLabel("Question").fill("Should the weekly planning move from Monday to Tuesday?");
  await oscar.getByLabel("Context").fill("Mondays are full of support requests from the weekend.");
  await oscar
    .getByLabel("Proposal", { exact: true })
    .fill("From next month, the weekly planning takes place on Tuesdays at 10:00.");
  await oscar.getByLabel("Impact").selectOption("large");
  await oscar.getByRole("combobox", { name: "Feedback givers" }).click();
  await oscar.getByRole("option", { name: "Fiona Backend" }).click();
  await oscar.keyboard.press("Escape");
  await oscar.getByRole("button", { name: "Save draft" }).click();

  await expect(oscar.getByRole("heading", { level: 1 })).toContainText(TITLE);
  await oscar.getByRole("button", { name: "Submit" }).click();
  await confirmPersonalData(oscar);
  await oscar.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(oscar.getByRole("button", { name: "Start the objection round" })).toBeVisible();
  const ref = new URL(oscar.url()).pathname.split("/").at(-1)!;

  // Fiona gives feedback in the feedback phase.
  const fiona = await signIn(browser, "fiona");
  await expect(sidebar(fiona).getByRole("link", { name: "Logbook", exact: true })).toBeVisible();
  await fiona.goto(`/logbook/${ref}`);
  await fiona.getByRole("button", { name: "Give feedback" }).click();
  await fiona
    .getByRole("dialog")
    .getByRole("textbox", { name: "Text" })
    .fill("Tuesday works for the Engineering team.");
  await confirmPersonalData(fiona);
  await fiona.getByRole("dialog").getByRole("button", { name: "Give feedback" }).click();
  await expect(fiona.getByText("Tuesday works for the Engineering team.")).toBeVisible();

  // Everyone asked has answered, so Oscar may start the objection round early.
  await oscar.reload();
  await oscar.getByRole("button", { name: "Start the objection round" }).click();
  // The button goes once the server has started the round; only then may Fiona see it.
  // (Not the text "objection round": the checklist says "The objection round has started" all along.)
  await expect(oscar.getByRole("button", { name: "Start the objection round" })).toBeHidden();
  await expect(oscar.getByText("Objection round", { exact: true })).toBeVisible();

  await fiona.reload();
  await fiona.getByRole("button", { name: "Give your Go" }).click();
  await fiona.getByRole("dialog").getByRole("button", { name: "Give your Go" }).click();
  await expect(fiona.getByRole("button", { name: "Withdraw my Go" })).toBeVisible();

  await ada.goto(`/logbook/${ref}`);
  await ada.getByRole("button", { name: "Raise an objection" }).click();
  await ada
    .getByRole("dialog")
    .getByRole("textbox", { name: "Text" })
    .fill("Tuesday clashes with the monthly review.");
  await confirmPersonalData(ada);
  await ada.getByRole("dialog").getByRole("button", { name: "Raise an objection" }).click();
  await expect(ada.getByText("Tuesday clashes with the monthly review.")).toBeVisible();

  // Two-way: the objection doesn't block, but the decision explains how it was handled.
  await oscar.reload();
  await oscar.getByRole("link", { name: "Decide" }).click();
  await oscar.getByLabel("Rationale").fill("Mondays stay free for the support requests of the weekend.");
  await oscar.getByLabel("How objections were addressed").fill("The monthly review moves to Wednesday.");
  await oscar.getByRole("checkbox", { name: /contains no personal data/ }).check();
  await oscar.getByRole("button", { name: "Publish the decision" }).click();
  await expect(oscar.getByRole("heading", { name: "Decision", exact: true })).toBeVisible();
  await expect(oscar.getByText("The monthly review moves to Wednesday.")).toBeVisible();

  await sidebar(oscar).getByRole("link", { name: "Logbook", exact: true }).click();
  const card = oscar.getByRole("main").getByRole("listitem").filter({ hasText: TITLE });
  await expect(card).toContainText("Decided");
  await expect(card).toContainText("Must read");

  await sidebar(oscar).getByRole("link", { name: "Overview" }).click();
  const decisions = oscar.locator('[aria-labelledby="overview-decisions"]');
  await expect(decisions.getByRole("link", { name: TITLE })).toBeVisible();

  for (const page of [ada, oscar, fiona]) await page.context().close();
});
