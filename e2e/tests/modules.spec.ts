import { expect, test } from "@playwright/test";
import { apiCall, sidebar, signIn } from "./helpers";

/*
 * An admin turns the Logbook off for everyone and on again: its pages and
 * its entries in both sidebars (the Hub's and the administration's) go and
 * come back.
 */

test("an admin turns a module off and on again", async ({ browser }) => {
  const ada = await signIn(browser, "ada");
  await expect(ada.getByRole("link", { name: "Open the administration" })).toBeVisible();
  // A retry starts from the Logbook being on.
  await apiCall(ada, "PUT", "/modules/logbook", { enabled: true });

  await ada.getByRole("link", { name: "Open the administration" }).click();
  await sidebar(ada).getByRole("link", { name: "Modules" }).click();
  await ada.getByRole("switch", { name: "Logbook" }).click();
  await ada.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(ada.getByRole("switch", { name: "Logbook" })).not.toBeChecked();
  await expect(sidebar(ada).getByRole("link", { name: "Logbook settings" })).toHaveCount(0);

  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(sidebar(oscar).getByRole("link", { name: "Logbook", exact: true })).toHaveCount(0);
  await oscar.goto("/logbook");
  await expect(oscar.getByText("Not found")).toBeVisible();

  await ada.getByRole("switch", { name: "Logbook" }).click();
  await expect(ada.getByRole("switch", { name: "Logbook" })).toBeChecked();
  await expect(sidebar(ada).getByRole("link", { name: "Logbook settings" })).toBeVisible();
  await ada.getByRole("link", { name: "Close the administration" }).click();
  await expect(sidebar(ada).getByRole("link", { name: "Logbook", exact: true })).toBeVisible();

  await oscar.goto("/logbook");
  await expect(oscar.getByRole("heading", { name: "Logbook", level: 1 })).toBeVisible();

  await ada.context().close();
  await oscar.context().close();
});
