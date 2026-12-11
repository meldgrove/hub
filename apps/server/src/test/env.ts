/**
 * Environment of every test process. Integration tests use TEST_DATABASE_URL
 * (default: the hub_test database of compose.dev.yaml) and, for search by
 * meaning, TEST_QDRANT_URL (default: the Qdrant of compose.dev.yaml).
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://hub:hub@localhost:55460/hub_test";
export const TEST_QDRANT_URL = process.env.TEST_QDRANT_URL ?? "http://localhost:6390";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.APP_URL = "http://localhost:3000";
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-1234";
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.LOG_LEVEL = "silent";
process.env.OIDC_ISSUER ??= "http://localhost:8110/realms/hub";
process.env.OIDC_CLIENT_ID ??= "hub";
process.env.OIDC_CLIENT_SECRET ??= "test-client-secret";
process.env.ADMIN_EMAILS ??= "root@example.org";
