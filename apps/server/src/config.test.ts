import { afterEach, describe, expect, it } from "vitest";
import { config, resetConfigForTests } from "./config";

function withEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  resetConfigForTests();
  return config;
}

describe("ADMIN_EMAILS", () => {
  afterEach(() => withEnv("ADMIN_EMAILS", undefined));

  it("is a lowercase list", () => {
    expect(withEnv("ADMIN_EMAILS", " Ada@Example.org, bob@example.org ,")().adminEmails).toEqual([
      "ada@example.org",
      "bob@example.org",
    ]);
  });

  it("refuses entries that are not email addresses", () => {
    expect(withEnv("ADMIN_EMAILS", "ada")).toThrow(/ADMIN_EMAILS/);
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
