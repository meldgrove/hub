import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * Meetings: Fiona writes the log of a call with Oscar by hand: notes, a
 * decision she also takes to the Logbook, a task for Oscar, which reaches
 * his inbox in Projects, and the call's transcript. Ada, who wasn't there,
 * reads the log and its transcript but doesn't write in it. Fiona deletes
 * the log; Oscar's task stays.
 */

const TITLE = "Call with the print shop";
const DECISION = "We print 500 annual reports on recycled paper.";
const TASK = "Send the print shop the final PDF";
const TRANSCRIPT = "Fiona: Can you print on recycled paper?\nPrint shop: Yes, for the same price now.";

test("people log a meeting: notes, a decision for the Logbook and a task for the inbox", async ({
  browser,
}) => {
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

  // Notes, a decision and a task.
  await fiona.getByLabel("Notes").fill("Paper prices went up; recycled paper costs the same now.");
  await fiona.getByRole("button", { name: "Save notes" }).click();
  await expect(fiona.getByText("Notes saved")).toBeVisible();
  await fiona.getByRole("textbox", { name: "Decision", exact: true }).fill(DECISION);
  await fiona.getByRole("button", { name: "Add decision" }).click();
  await expect(fiona.getByRole("list", { name: "Decisions" }).getByText(DECISION)).toBeVisible();
  await fiona.getByLabel("Task", { exact: true }).fill(TASK);
  await fiona.getByLabel("Owner").selectOption({ label: "Oscar Operations" });
  await fiona.getByRole("button", { name: "Add task" }).click();
  const tasks = fiona.getByRole("list", { name: "Tasks" });
  await expect(tasks.getByText(TASK)).toBeVisible();
  await expect(tasks.getByText("Oscar Operations")).toBeVisible();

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

  // Oscar finds the task on My tasks and writes in the log too.
  const oscar = await signIn(browser, "oscar");
  await sidebar(oscar).getByRole("link", { name: "My tasks" }).click();
  await expect(oscar.getByRole("link", { name: new RegExp(TASK) })).toBeVisible();
  await oscar.goto(logUrl);
  await expect(oscar.getByRole("button", { name: "Save notes" })).toBeVisible();

  // Ada wasn't there: she reads the log, its decision and task, and writes nothing.
  await ada.goto(logUrl);
  await expect(ada.getByText("Only the meeting's people write in this log.")).toBeVisible();
  await expect(ada.getByText(DECISION)).toBeVisible();
  await expect(ada.getByRole("list", { name: "Tasks" }).getByText(TASK)).toBeVisible();
  await expect(ada.getByRole("link", { name: new RegExp(TASK) })).toBeHidden();
  await expect(ada.getByRole("button", { name: "Save notes" })).toBeHidden();
  await ada.getByRole("button", { name: "Show the transcript" }).click();
  await expect(ada.getByText("Fiona: Can you print on recycled paper?")).toBeVisible();

  // The log is listed with its counts; Fiona deletes it, and the task stays.
  await sidebar(fiona).getByRole("link", { name: "Meetings" }).click();
  await expect(fiona.getByRole("link", { name: new RegExp(TITLE) })).toBeVisible();
  await fiona.goto(logUrl);
  await fiona.getByRole("button", { name: "Delete log" }).click();
  await fiona.getByRole("alertdialog").getByRole("button", { name: "Delete log" }).click();
  await expect(fiona.getByText("Log deleted")).toBeVisible();
  await oscar.goto("/tasks");
  await expect(oscar.getByRole("link", { name: new RegExp(TASK) })).toBeVisible();

  for (const page of [fiona, oscar, ada]) await page.context().close();
});
