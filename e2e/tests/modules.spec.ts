import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * An admin turns the Logbook off for everyone and on again: its pages, its
 * sidebar entries and its overview card go and come back.
 */

test("an admin turns a module off and on again", async ({ browser }) => {
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Modules" })).toBeVisible();
  // A retry starts from the Logbook being on.
  await apiCall(ada, "PUT", "/modules/logbook", { enabled: true });

  await sidebar(ada).getByRole("link", { name: "Modules" }).click();
  await ada.getByRole("switch", { name: "Logbook" }).click();
  await ada.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(ada.getByRole("switch", { name: "Logbook" })).not.toBeChecked();
  await expect(sidebar(ada).getByRole("link", { name: "Logbook", exact: true })).toHaveCount(0);
  await expect(sidebar(ada).getByRole("link", { name: "Logbook settings" })).toHaveCount(0);

  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(sidebar(oscar).getByRole("link", { name: "Logbook", exact: true })).toHaveCount(0);
  await expect(oscar.getByRole("heading", { name: "Important decisions" })).toHaveCount(0);
  await oscar.goto("/logbook");
  await expect(oscar.getByText("Not found")).toBeVisible();

  await ada.getByRole("switch", { name: "Logbook" }).click();
  await expect(ada.getByRole("switch", { name: "Logbook" })).toBeChecked();
  await expect(sidebar(ada).getByRole("link", { name: "Logbook", exact: true })).toBeVisible();

  await oscar.goto("/logbook");
  await expect(oscar.getByRole("heading", { name: "Logbook", level: 1 })).toBeVisible();

  await ada.context().close();
  await oscar.context().close();
});
