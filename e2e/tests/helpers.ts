import { expect, type Browser, type Locator, type Page } from "@playwright/test";

export const PASSWORD = "hub-dev";
export const APP = "http://localhost:3000";
export const KEYCLOAK = "http://localhost:8110";

/** Signs in through Keycloak in a fresh browser context; returns its page. */
export async function signIn(
  browser: Browser,
  user: string,
  options: { locale?: string } = {},
): Promise<Page> {
  const context = await browser.newContext({ locale: options.locale });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByRole("button", { name: /Keycloak/ }).click();
  await page.locator("#username").fill(`${user}@example.org`);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  return page;
}

/** A JSON API call with the page's session, as the web app makes it. */
export async function apiCall<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const response = await page.request.fetch(`/api/v1${path}`, {
    method,
    data,
    headers: { origin: APP, accept: "application/json" },
  });
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** A call to Keycloak's Admin API as its bootstrap admin (compose.dev.yaml). */
export async function keycloakAdmin(method: string, path: string): Promise<Response> {
  const tokenResponse = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: "admin",
      password: "admin",
    }),
  });
  const { access_token: token } = (await tokenResponse.json()) as { access_token: string };
  return fetch(`${KEYCLOAK}/admin/realms/hub${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
}

/** The sidebar's navigation (the breadcrumb repeats the current page's name). */
export function sidebar(page: Page): Locator {
  return page.getByRole("navigation", { name: /^(Main|Hauptnavigation)$/ });
}
