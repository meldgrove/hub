import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { config, EXAMPLE_SECRETS, resetConfigForTests } from "./config";

function withEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  resetConfigForTests();
  return config;
}

describe("staff sign-in", () => {
  const initial = { ...process.env };
  afterEach(() => {
    process.env = { ...initial };
    resetConfigForTests();
  });
  it("allows explicit local assignments without groups but always requires an issuer", () => {
    process.env.DIRECTORY = "local";
    process.env.GROUP_MEMBERS = "-";
    process.env.GROUP_ADMINS = "-";
    expect(withEnv("ADMIN_EMAILS", "someone@example.org")().DIRECTORY).toBe("local");
    expect(config()).not.toHaveProperty("adminEmails");
    expect(withEnv("OIDC_ISSUER", undefined)).toThrow(/OIDC_ISSUER/);
    expect(withEnv("OIDC_ISSUER", "http://id.example.org")).toThrow(/OIDC_ISSUER/);
  });

  it("requires a separate pilot credential, PKCE and matched local origins", () => {
    Object.assign(process.env, {
      DIRECTORY: "local",
      APP_URL: "https://hub.localhost",
      OIDC_ISSUER: "https://login.localhost",
      IAM_ORIGIN: "https://iam.localhost",
    });
    const token = "b".repeat(64);
    expect(withEnv("IAM_PILOT_TOKEN", token)().IAM_NATIVE).toBe(false);
    expect(withEnv("OIDC_CLIENT_SECRET", token)).toThrow(/IAM_PILOT_TOKEN/);
    withEnv("OIDC_CLIENT_SECRET", "distinct");
    expect(withEnv("OIDC_PKCE", "false")).toThrow(/IAM_PILOT_TOKEN/);
    withEnv("OIDC_PKCE", "true");
    expect(withEnv("IAM_ORIGIN", "https://other.localhost")).toThrow(/IAM_PILOT_TOKEN/);
  });

  it("uses the external provider by default and rejects ambiguous native IAM settings", () => {
    expect(config().IAM_NATIVE).toBe(false);
    expect(withEnv("IAM_NATIVE", "enabled")).toThrow(/IAM_NATIVE/);
    expect(withEnv("IAM_NATIVE", "1")).toThrow(/OIDC_ISSUER/);
    expect(withEnv("OIDC_ISSUER", "https://login.example.org")()).toMatchObject({
      GROUP_ADMINS: null,
      GROUP_SUPERADMINS: null,
      OIDC_SCOPES: "openid profile email groups",
    });
    expect(withEnv("DIRECTORY", "local")).toThrow(/IAM_NATIVE/);
    expect(withEnv("DIRECTORY", "keycloak")).toThrow(/IAM_NATIVE/);
    withEnv("DIRECTORY", "oidc");
    expect(withEnv("OIDC_PKCE", "false")).toThrow(/IAM_NATIVE/);
    withEnv("OIDC_PKCE", "true");
    expect(withEnv("KEYCLOAK_CLIENT_SECRET", "unused")).toThrow(/IAM_NATIVE/);
    withEnv("KEYCLOAK_CLIENT_SECRET", undefined);
    expect(withEnv("GROUP_MEMBERS", "-")).toThrow(/GROUP_MEMBERS/);
    withEnv("GROUP_MEMBERS", "/hub");
    expect(withEnv("NODE_ENV", "production")).toThrow(/APP_URL/);
  });
});

describe("GROUP_TEAMS", () => {
  afterEach(() => withEnv("GROUP_TEAMS", undefined));

  it("is off with a dash", () => {
    expect(withEnv("GROUP_TEAMS", "-")().GROUP_TEAMS).toBeNull();
  });
});

describe("GOOGLE_CLIENT_ID and NOTION_CLIENT_ID", () => {
  afterEach(() => {
    withEnv("GOOGLE_CLIENT_ID", undefined);
    withEnv("NOTION_CLIENT_SECRET", undefined);
  });

  it("need their secret", () => {
    expect(withEnv("GOOGLE_CLIENT_ID", "client")).toThrow(/GOOGLE_CLIENT_SECRET/);
    withEnv("GOOGLE_CLIENT_ID", undefined);
    expect(withEnv("NOTION_CLIENT_SECRET", "secret")).toThrow(/NOTION_CLIENT_ID/);
  });
});

describe("AUTH_SECRET and ENCRYPTION_KEY", () => {
  const original = { ...process.env };
  afterEach(() => {
    for (const name of ["APP_URL", "NODE_ENV", "AUTH_SECRET", "ENCRYPTION_KEY"]) {
      withEnv(name, original[name]);
    }
  });

  const example = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
  const exampleValue = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(example)?.[1]?.trim() ?? "";

  it("lists the values of .env.example", () => {
    expect(EXAMPLE_SECRETS.AUTH_SECRET).toContain(exampleValue("AUTH_SECRET"));
    expect(EXAMPLE_SECRETS.ENCRYPTION_KEY).toContain(exampleValue("ENCRYPTION_KEY"));
  });

  it("refuses the example values outside local development", () => {
    withEnv("APP_URL", "https://hub.example.org");
    expect(withEnv("AUTH_SECRET", exampleValue("AUTH_SECRET"))).toThrow(/AUTH_SECRET/);
    withEnv("AUTH_SECRET", original.AUTH_SECRET);
    expect(withEnv("ENCRYPTION_KEY", exampleValue("ENCRYPTION_KEY"))).toThrow(/ENCRYPTION_KEY/);
  });

  it("refuses them in production, also on localhost", () => {
    withEnv("NODE_ENV", "production");
    expect(withEnv("AUTH_SECRET", exampleValue("AUTH_SECRET"))).toThrow(/AUTH_SECRET/);
  });

  it("accepts them for local development", () => {
    withEnv("APP_URL", "http://localhost:5173");
    withEnv("AUTH_SECRET", exampleValue("AUTH_SECRET"));
    expect(withEnv("ENCRYPTION_KEY", exampleValue("ENCRYPTION_KEY"))().APP_URL).toBe("http://localhost:5173");
  });
});

describe("CRM_ORIGIN", () => {
  afterEach(() => withEnv("CRM_ORIGIN", undefined));
  it("pins a single https origin without credentials or paths", () => {
    expect(withEnv("CRM_ORIGIN", "")().CRM_ORIGIN).toBeUndefined();
    expect(withEnv("CRM_ORIGIN", "https://crm.example.org/")().CRM_ORIGIN).toBe("https://crm.example.org");
    for (const url of [
      "https://crm.example.org/foo",
      "http://crm.example.org",
      "https://user@crm.example.org",
      "https://crm.example.org?x=y",
      "https://crm.example.org#anything",
    ]) {
      expect(withEnv("CRM_ORIGIN", url)).toThrow(/CRM_ORIGIN/);
    }
  });
});
