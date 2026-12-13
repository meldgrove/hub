import { defineConfig, devices } from "@playwright/test";

/*
 * End-to-end tests: a real browser against the built app (npm run build),
 * signing in through the Keycloak of compose.dev.yaml. The app gets a fresh
 * database, hub_e2e.
 */
const PORT = 3000;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never", outputFolder: "../playwright-report" }]]
    : [["list"]],
  outputDir: "../test-results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "en-US",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command:
      "node e2e/reset-database.mjs && node --import ./apps/server/dist/instrument.mjs ./apps/server/dist/main.mjs",
    cwd: "..",
    url: `http://localhost:${PORT}/-/readyz`,
    timeout: 90_000,
    reuseExistingServer: false,
    stdout: "pipe",
    env: {
      // Only the isolated Keycloak fixture uses a loopback HTTP issuer.
      NODE_ENV: "test",
      PORT: String(PORT),
      APP_URL: `http://localhost:${PORT}`,
      DATABASE_URL: "postgres://hub:hub@localhost:55460/hub_e2e",
      RUN_MIGRATIONS: "true",
      AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e-secret",
      ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      OIDC_ISSUER: "http://localhost:8110/realms/hub",
      OIDC_CLIENT_ID: "hub",
      OIDC_CLIENT_SECRET: "hub-dev-client-secret",
      OIDC_PROVIDER_NAME: "Keycloak",
      DIRECTORY: "keycloak",
      GROUP_SUPERADMINS: "/hub-superadmins",
      WEB_DIST_DIR: "apps/web/dist",
      // Clients for connecting accounts; the tests never reach Google or Notion.
      GOOGLE_CLIENT_ID: "e2e-google-client",
      GOOGLE_CLIENT_SECRET: "e2e-google-secret",
      NOTION_CLIENT_ID: "e2e-notion-client",
      NOTION_CLIENT_SECRET: "e2e-notion-secret",
      LOG_LEVEL: "warn",
    },
  },
});
