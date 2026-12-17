import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

const TITLE = "Call with the print shop";
const DECISION = "We print 500 annual reports on recycled paper.";
const TRANSCRIPT = "Fiona: Can you print on recycled paper?\nPrint shop: Yes, for the same price now.";

test("people log a meeting: notes, a decision for the Logbook and a transcript", async ({ browser }) => {
  // Ada, an admin, syncs the directory so that Oscar can be chosen.
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Meetings" })).toBeVisible();
  await apiCall(ada, "POST", "/directory/sync");

  // Fiona writes a log for a call that isn't in her calendar.
  const fiona = await signIn(browser, "fiona");
  await sidebar(fiona).getByRole("link", { name: "Meetings" }).click();
  await expect(fiona.getByRole("heading", { name: "Meetings", level: 1 })).toBeVisible();
  await fiona.getByRole("link", { name: "New log" }).click();
  await fiona.getByLabel("Title").fill(TITLE);
  await fiona.getByLabel("Start").fill("09:00");
  await fiona.getByLabel("End").fill("09:30");
  await fiona.getByLabel("Who was there").click();
  await fiona.getByRole("option", { name: /Oscar Operations/ }).click();
  await fiona.keyboard.press("Escape");
  await fiona.getByRole("button", { name: "Create log" }).click();
  await expect(fiona.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  const logUrl = fiona.url();
  expect(logUrl).toMatch(/\/meetings\/[0-9a-f-]{36}$/);

  // Notes and a decision.
  await fiona.getByLabel("Notes").fill("Paper prices went up; recycled paper costs the same now.");
  await fiona.getByRole("button", { name: "Calm mode", exact: true }).click();
  await expect(fiona.getByRole("textbox", { name: "Transcript" })).toBeHidden();
  await expect(fiona.getByLabel("Notes")).toHaveValue(
    "Paper prices went up; recycled paper costs the same now.",
  );
  await fiona.getByRole("button", { name: "Show details" }).click();
  await expect(fiona.getByRole("textbox", { name: "Transcript" })).toBeVisible();
  await fiona.getByRole("button", { name: "End calm mode" }).click();
  await fiona.getByRole("button", { name: "Save notes" }).click();
  await expect(fiona.getByText("Notes saved")).toBeVisible();
  await fiona.getByRole("textbox", { name: "Decision", exact: true }).fill(DECISION);
  await fiona.getByRole("button", { name: "Add decision" }).click();
  await expect(fiona.getByRole("list", { name: "Decisions" }).getByText(DECISION)).toBeVisible();
  await expect(fiona.getByRole("button", { name: "Add task" })).toHaveCount(0);

  // The transcript of the call, pasted as plain text.
  await fiona.getByRole("textbox", { name: "Transcript" }).fill(TRANSCRIPT);
  await fiona.getByRole("button", { name: "Save transcript" }).click();
  await expect(fiona.getByText("Transcript saved")).toBeVisible();

  // The decision matters to everyone: the Logbook's form opens filled in.
  await fiona.getByRole("link", { name: "Add to Logbook" }).click();
  await expect(fiona).toHaveURL(/\/logbook\/new/);
  await expect(fiona.getByLabel("Title", { exact: true })).toHaveValue(DECISION);
  await expect(fiona.getByLabel("Decision", { exact: true })).toHaveValue(DECISION);
  await expect(fiona.getByLabel("Links")).toHaveValue(logUrl);

  // Oscar may also edit the log.
  const oscar = await signIn(browser, "oscar");
  await oscar.goto(logUrl);
  await expect(oscar.getByRole("button", { name: "Save notes" })).toBeVisible();

  const history = new URL(logUrl).pathname.replace("/meetings/", "/api/v1/meetings/logs/") + "/history";
  const historyRequests: string[] = [];
  ada.on("request", (request) => {
    if (new URL(request.url()).pathname === history) historyRequests.push(request.url());
  });
  await ada.goto(logUrl);
  await expect(ada.getByText("Only the meeting's people write in this log.")).toBeVisible();
  await expect(ada.getByText(DECISION)).toBeVisible();
  await expect(ada.getByRole("button", { name: "Save notes" })).toBeHidden();
  await ada.getByRole("button", { name: "Show the transcript" }).click();
  await expect(ada.getByText("Fiona: Can you print on recycled paper?")).toBeVisible();

  expect(historyRequests).toHaveLength(0);
  await ada.getByRole("button", { name: "History" }).click();
  await expect(ada.getByRole("list", { name: "History" }).getByText(/started the log/)).toBeVisible();
  expect(historyRequests).toHaveLength(1);

  await sidebar(fiona).getByRole("link", { name: "Meetings" }).click();
  await expect(fiona.getByRole("link", { name: new RegExp(TITLE) })).toBeVisible();
  await fiona.goto(logUrl);
  await fiona.getByRole("button", { name: "Delete log" }).click();
  await fiona.getByRole("alertdialog").getByRole("button", { name: "Delete log" }).click();
  await expect(fiona.getByText("Log deleted")).toBeVisible();

  for (const page of [fiona, oscar, ada]) await page.context().close();
});
