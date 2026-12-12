import { describe, expect, it } from "vitest";
import { decodeEntities, isBulk, missingGooglePermissions, parseAddress, GOOGLE_SCOPES } from "./google";
import { taskProperties } from "./notion";

describe("Gmail helpers", () => {
  it("splits sender names and addresses", () => {
    expect(parseAddress('"Lovelace, Ada" <ada@example.org>')).toEqual({
      name: "Lovelace, Ada",
      email: "ada@example.org",
    });
    expect(parseAddress("Ada <ada@example.org>")).toEqual({ name: "Ada", email: "ada@example.org" });
    expect(parseAddress("<ada@example.org>")).toEqual({ name: null, email: "ada@example.org" });
    expect(parseAddress("ada@example.org")).toEqual({ name: null, email: "ada@example.org" });
    expect(parseAddress("")).toEqual({ name: null, email: null });
    expect(parseAddress('Ada "the" Lovelace <ada@example.org>')).toEqual({
      name: 'Ada "the" Lovelace',
      email: "ada@example.org",
    });
    expect(parseAddress("<>")).toEqual({ name: null, email: null });
  });

  it("parses headers a sender padded with whitespace in linear time", () => {
    // A backtracking regex needed seconds for a few thousand spaces (cubic time).
    const padded = `a@example.org,${"\u3000".repeat(200_000)}x`;
    const started = performance.now();
    expect(padded.split(",").map((part) => parseAddress(part).email)).toEqual(["a@example.org", null]);
    expect(parseAddress(`${" ".repeat(200_000)}<ada@example.org>`).email).toBe("ada@example.org");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("decodes the entities of previews", () => {
    expect(decodeEntities("Tom &amp; Jerry&#39;s &quot;plan&quot; &#x2014; &lt;b&gt; &unknown;")).toBe(
      'Tom & Jerry\'s "plan" — <b> &unknown;',
    );
  });

  it("recognises newsletters and automatic messages", () => {
    const headers = (entries: Record<string, string>) => new Map(Object.entries(entries));
    expect(isBulk(headers({ "list-unsubscribe": "<mailto:x>" }), "news@example.org")).toBe(true);
    expect(isBulk(headers({ "list-id": "team.example.org" }), "ada@example.org")).toBe(true);
    expect(isBulk(headers({ precedence: "bulk" }), "ada@example.org")).toBe(true);
    expect(isBulk(headers({ "auto-submitted": "auto-replied" }), "ada@example.org")).toBe(true);
    expect(isBulk(headers({ "auto-submitted": "no" }), "ada@example.org")).toBe(false);
    expect(isBulk(headers({}), "no-reply@example.org")).toBe(true);
    expect(isBulk(headers({}), "ada@example.org")).toBe(false);
  });

  it("names the permissions not granted", () => {
    expect(missingGooglePermissions(Object.values(GOOGLE_SCOPES))).toEqual([]);
    expect(missingGooglePermissions([GOOGLE_SCOPES.email])).toEqual(["calendar"]);
    expect(missingGooglePermissions([])).toEqual(["calendar", "email"]);
  });
});

describe("Notion task databases", () => {
  it("finds the title, assignee, status and due date", () => {
    const found = taskProperties({
      Task: { id: "title", type: "title" },
      "Created by": { id: "c", type: "people" },
      Zuständig: { id: "z", type: "people" },
      Status: { id: "s", type: "status" },
      Erstellt: { id: "e", type: "date" },
      Fällig: { id: "f", type: "date" },
    });
    expect(found?.assignee[0]).toBe("Zuständig");
    expect(found?.due?.[0]).toBe("Fällig");
    expect(found?.title[0]).toBe("Task");
  });

  it("takes the only people and date properties, and skips databases without assignee or status", () => {
    const found = taskProperties({
      Name: { id: "title", type: "title" },
      Person: { id: "p", type: "people" },
      State: { id: "s", type: "status" },
      When: { id: "w", type: "date" },
    });
    expect([found?.assignee[0], found?.due?.[0]]).toEqual(["Person", "When"]);
    expect(
      taskProperties({ Name: { id: "title", type: "title" }, State: { id: "s", type: "status" } }),
    ).toBeNull();
  });
});
