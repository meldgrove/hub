import { expect, test } from "@playwright/test";
import { sidebar, signIn } from "./helpers";

/*
 * Connecting one's own Google and Notion accounts. The consent pages are
 * stood in for: the tests check what the Hub sends there and how it handles
 * the way back, never reaching Google or Notion.
 */

test("the overview asks each person to connect their own accounts", async ({ browser }) => {
  const page = await signIn(browser, "oscar");
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  const section = (name: string) => page.getByRole("region", { name });
  await expect(section("Today's meetings").getByText("Connect Google")).toBeVisible();
  await expect(section("Important emails").getByText("Connect Google")).toBeVisible();
  await expect(section("Open tasks").getByText("Connect Notion")).toBeVisible();
  await page.context().close();
});

test("connecting Google goes to its consent page and back to My settings", async ({ browser }) => {
  const page = await signIn(browser, "oscar");
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await page.route("https://accounts.google.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Consent</h1>" }),
  );
  await page.goto("/settings");
  const google = page.getByRole("listitem").filter({ hasText: "Gmail" });
  await expect(google).toContainText("Not connected");
  await google.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("heading", { name: "Consent" })).toBeVisible();

  const consent = new URL(page.url());
  expect(consent.pathname).toBe("/o/oauth2/v2/auth");
  expect(consent.searchParams.get("client_id")).toBe("e2e-google-client");
  expect(consent.searchParams.get("redirect_uri")).toBe(
    "http://localhost:3000/api/v1/connections/google/callback",
  );
  expect(consent.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/gmail.readonly");
  expect(consent.searchParams.get("scope")).toContain(
    "https://www.googleapis.com/auth/calendar.events.readonly",
  );
  expect(consent.searchParams.get("access_type")).toBe("offline");
  expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
  expect(consent.searchParams.get("login_hint")).toBe("oscar@example.org");

  // The person declines: Google sends them back with an error.
  await page.goto(
    `/api/v1/connections/google/callback?state=${consent.searchParams.get("state")}&error=access_denied`,
  );
  await expect(page).toHaveURL(/\/settings#connections$/);
  await expect(page.getByText("Google was not connected.")).toBeVisible();
  await expect(google).toContainText("Not connected");
  await page.context().close();
});

test("connecting Notion lets the person pick their pages", async ({ browser }) => {
  const page = await signIn(browser, "fiona");
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await page.route("https://api.notion.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Pick pages</h1>" }),
  );
  await page.goto("/settings");
  await page
    .getByRole("listitem")
    .filter({ hasText: "Notion" })
    .getByRole("button", { name: "Connect" })
    .click();
  await expect(page.getByRole("heading", { name: "Pick pages" })).toBeVisible();
  const consent = new URL(page.url());
  expect(consent.pathname).toBe("/v1/oauth/authorize");
  expect(consent.searchParams.get("owner")).toBe("user");
  expect(consent.searchParams.get("client_id")).toBe("e2e-notion-client");

  // A made-up state never connects anything.
  await page.goto("/api/v1/connections/notion/callback?state=made-up&code=code");
  await expect(page.getByText("Notion could not be connected. Try again.")).toBeVisible();
  await page.context().close();
});
