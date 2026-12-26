import { expect, test } from "@playwright/test";
import { apiCall, keycloakAdmin, sidebar, signIn } from "./helpers";

/*
 * One story through the Hub with the Keycloak of compose.dev.yaml: who gets
 * in, the overview, people and teams, language and time zone, the admins'
 * pages, and sign-out at Keycloak ending the Hub's session.
 */

test("a new Hub session reuses Keycloak and Sign out ends that login", async ({ browser }) => {
  const page = await signIn(browser, "ada");
  await expect(sidebar(page)).toBeVisible();
  await page.context().clearCookies({ name: /^hub\./ });
  const attempts: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/protocol/openid-connect/auth"))
      attempts.push(url.searchParams.get("prompt") ?? "");
  });
  await page.goto("/settings?from=link#connections");
  await expect(page.getByRole("heading", { name: "My settings" })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\?from=link#connections$/);
  expect(attempts).toEqual(["none"]);
  await page.getByRole("button", { name: "Ada Admin", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Keycloak" })).toBeVisible();
  await page.context().close();
});

test("someone in none of the groups cannot sign in", async ({ browser }) => {
  const page = await signIn(browser, "nora");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText(/This account has no access/)).toBeVisible();
  await page.context().close();
});

test("a member's first visit takes the browser's time zone and language", async ({ browser }) => {
  const page = await signIn(browser, "erin", { locale: "de-DE" });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Erin");
  // The first visit stores the browser's language and time zone; the page turns German.
  await expect(sidebar(page).getByRole("link", { name: "Übersicht" })).toBeVisible();
  const me = await apiCall<{ locale: string; timeZone: string | null }>(page, "GET", "/me");
  expect(me).toMatchObject({ locale: "de", timeZone: "Europe/Berlin" });
  await expect(page.getByRole("heading", { name: "Termine", exact: true })).toBeVisible();
  await page.context().close();
});

test("members find people and their teams in search; the admin pages stay closed", async ({ browser }) => {
  const page = await signIn(browser, "oscar");
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: "Access" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open the administration" })).toHaveCount(0);

  await page.getByRole("button", { name: /^Oscar Operations/ }).click();
  await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Administration" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Ada is in the admins group, Fiona in a subgroup of Engineering and in Finance. The directory
  // sync at start adds them before their first sign-in; the search asks only once per query.
  await expect
    .poll(
      async () => (await apiCall<{ items: { teams: unknown[] }[] }>(page, "GET", "/people?q=Fiona")).items,
    )
    .toEqual([expect.objectContaining({ teams: [expect.anything(), expect.anything()] })]);
  const results = async (query: string) => {
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox").fill(query);
    await expect(dialog.getByRole("status")).not.toHaveText("Searching…");
    return dialog.getByRole("option");
  };
  await expect((await results("Fiona")).filter({ hasText: "Fiona Backend" })).toContainText(
    "Engineering, Finance",
  );
  await page.keyboard.press("Escape");
  await expect((await results("Ada")).filter({ hasText: "Ada Admin" })).toContainText("Engineering");
  await page.keyboard.press("Escape");
  await expect((await results("Nora")).filter({ hasText: "Nora Nobody" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/admin/access");
  await expect(page.getByText("Not found")).toBeVisible();
  await page.context().close();
});

test("a member switches the language and the time zone", async ({ browser }) => {
  const page = await signIn(browser, "fiona");
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText("Engineering, Finance")).toBeVisible();

  await page.getByRole("combobox", { name: "Time zone" }).selectOption("America/New_York");
  await expect
    .poll(async () => (await apiCall<{ timeZone: string }>(page, "GET", "/me")).timeZone)
    .toBe("America/New_York");
  await page.getByRole("combobox", { name: "Language" }).selectOption("de");
  await expect(page.getByRole("heading", { name: "Meine Einstellungen" })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: "Übersicht" })).toBeVisible();
  await page.getByRole("combobox", { name: "Sprache" }).selectOption("en");
  await expect(page.getByRole("heading", { name: "My settings" })).toBeVisible();
  await page.context().close();
});

test("an ordinary admin manages modules without superadmin controls", async ({ browser }) => {
  const page = await signIn(browser, "alma");
  await page.getByRole("link", { name: "Open the administration" }).click();
  await expect(page.getByRole("link", { name: "Back to Hub" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Hub", exact: true })).toHaveAttribute("href", "/admin");
  await expect(page.getByText("/hub-admins")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: "Modules" })).toBeVisible();
  for (const name of ["App switcher", "Audit log", "Updates", "AI model", "Service tokens"]) {
    await expect(sidebar(page).getByRole("link", { name })).toHaveCount(0);
  }
  await page.goto("/admin/apps");
  await expect(page.getByText("Not found")).toBeVisible();
  await page.context().close();
});

test("a superadmin sees everyone's access, syncs the directory and reads the audit log", async ({
  browser,
}) => {
  const page = await signIn(browser, "ada");
  // The administration is its own area with its own sidebar; the icon at the right of the header opens it.
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: "Access" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open the administration" }).click();
  await expect(page).toHaveURL(/\/admin\/access$/);
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Directory" })).toBeVisible();
  await expect(page.getByText("/hub-admins")).toBeVisible();
  await expect(page.getByText("/hub-superadmins")).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: "App switcher" })).toBeVisible();

  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("Connection works")).toBeVisible();
  await expect(page.getByText(/Synced \d+ people and 3 teams/).first()).toBeVisible();
  const erin = page.getByRole("row").filter({ hasText: "erin@example.org" });
  await expect(erin).toContainText("Member");

  await page.getByRole("tab", { name: "Without access" }).click();
  await expect(page).toHaveURL(/access=without/);

  await sidebar(page).getByRole("link", { name: "Audit log" }).click();
  await expect(page.getByText("directory.synced").first()).toBeVisible();

  await page.getByRole("link", { name: "Close the administration" }).click();
  await expect(sidebar(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page.context().close();
});

test("the administration header returns to the last Hub page with its filters", async ({ browser }) => {
  const page = await signIn(browser, "ada");
  await expect(page.getByRole("link", { name: "Open the administration" })).toBeVisible();
  await page.goto("/search?q=planning");
  await page.getByRole("button", { name: /^Ada Admin/ }).click();
  await page.getByRole("menuitem", { name: "Administration" }).click();
  await sidebar(page).getByRole("link", { name: "Modules" }).click();

  await page.getByRole("button", { name: /^Ada Admin/ }).click();
  await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Administration" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const header = page.getByRole("banner");
  const back = header.getByRole("link", { name: "Back to Hub" });
  await expect(back).toHaveText("Back to Hub");
  await expect(back).toBeVisible();
  await expect(header.getByRole("link", { name: "Close the administration" })).toHaveAttribute(
    "href",
    "/search?q=planning",
  );
  await page.setViewportSize({ width: 360, height: 780 });
  await back.click();
  await expect(page).toHaveURL(/\/search\?q=planning$/);
  await expect(back).toHaveCount(0);

  await page.goto("/admin/access");
  await back.click();
  await expect(page).toHaveURL(/\/$/);
  await page.context().close();
});

test("signing out at Keycloak ends the Hub's session", async ({ browser }) => {
  const page = await signIn(browser, "erin");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Erin");

  const users = (await (await keycloakAdmin("GET", "/users?username=erin&exact=true")).json()) as {
    id: string;
  }[];
  const logout = await keycloakAdmin("POST", `/users/${users[0]!.id}/logout`);
  expect(logout.ok).toBe(true);

  // Keycloak posted a logout token to the Hub, which ended the session.
  await expect
    .poll(async () =>
      (await page.request.get("/api/v1/me", { headers: { accept: "application/json" } })).status(),
    )
    .toBe(401);
  await page.reload();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.context().close();
});
