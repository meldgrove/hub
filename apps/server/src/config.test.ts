import { afterEach, describe, expect, it } from "vitest";
import { config, resetConfigForTests } from "./config";

function withEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  resetConfigForTests();
  return config;
}

describe("DEFAULT_TIME_ZONE", () => {
  afterEach(() => withEnv("DEFAULT_TIME_ZONE", undefined));

  it("defaults to UTC", () => {
    expect(withEnv("DEFAULT_TIME_ZONE", undefined)().DEFAULT_TIME_ZONE).toBe("UTC");
  });

  it("takes an IANA time zone", () => {
    expect(withEnv("DEFAULT_TIME_ZONE", "Europe/Berlin")().DEFAULT_TIME_ZONE).toBe("Europe/Berlin");
  });

  it("refuses an unknown zone", () => {
    expect(withEnv("DEFAULT_TIME_ZONE", "Mars/Olympus")).toThrow(/DEFAULT_TIME_ZONE/);
  });
});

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
