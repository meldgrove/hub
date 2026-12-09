import { describe, expect, it } from "vitest";
import { breadcrumbsFor, NAVIGATION, navMessages } from "./navigation";

const items = [
  { label: "Overview", href: "/" },
  { label: "People", href: "/people" },
  { label: "Access", href: "/admin/access" },
];

describe("breadcrumbsFor", () => {
  it("names the sidebar page itself", () => {
    expect(breadcrumbsFor("/", items)).toEqual([{ label: "Overview" }]);
    expect(breadcrumbsFor("/admin/access", items)).toEqual([{ label: "Access" }]);
  });

  it("leads back from a page below a sidebar page", () => {
    expect(breadcrumbsFor("/people/123", items)).toEqual([{ label: "People", href: "/people" }]);
  });

  it("has nothing for pages outside the sidebar", () => {
    expect(breadcrumbsFor("/settings", items)).toEqual([]);
    expect(breadcrumbsFor("/people-old", items)).toEqual([]);
  });
});

describe("NAVIGATION", () => {
  it("uses each shortcut once", () => {
    const shortcuts = NAVIGATION.flatMap((group) => group.items.flatMap((item) => item.shortcut ?? []));
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
  });

  it("has a German text for every item", () => {
    for (const group of NAVIGATION) {
      for (const key of [group.key, ...group.items.map((item) => item.key)]) {
        expect(navMessages.de[key]).toBeTruthy();
      }
    }
  });
});
