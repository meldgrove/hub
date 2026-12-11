import { describe, expect, it } from "vitest";
import { MODULES } from "@/modules";
import { breadcrumbsFor, navigationFor } from "./navigation";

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

  it("adds the steps a page names below its sidebar page", () => {
    const below = [{ label: "IT", href: "/people/it" }, { label: "Laptop" }];
    expect(breadcrumbsFor("/people/it/laptop", items, below)).toEqual([
      { label: "People", href: "/people" },
      ...below,
    ]);
    expect(breadcrumbsFor("/people", items, below)).toEqual([{ label: "People" }]);
    expect(breadcrumbsFor("/elsewhere", items, below)).toEqual([]);
  });

  it("has nothing for pages outside the sidebar", () => {
    expect(breadcrumbsFor("/settings", items)).toEqual([]);
    expect(breadcrumbsFor("/people-old", items)).toEqual([]);
  });
});

describe("navigationFor", () => {
  const labels = (groups: ReturnType<typeof navigationFor>) =>
    groups.map((group) => [group.label, group.items.map((item) => item.label)]);

  it("orders the entries of every module, and shows Administration to admins only", () => {
    expect(labels(navigationFor(MODULES, "admin", "en"))).toEqual([
      ["Hub", ["Overview", "My tasks", "Projects", "Logbook", "Handbook", "People"]],
      [
        "Administration",
        [
          "Access",
          "AI model",
          "Modules",
          "Service tokens",
          "Logbook settings",
          "Handbook spaces",
          "AI activity",
          "Audit log",
        ],
      ],
    ]);
    expect(labels(navigationFor(MODULES, "member", "de"))).toEqual([
      ["Hub", ["Übersicht", "Meine Aufgaben", "Projekte", "Logbuch", "Handbuch", "Personen"]],
    ]);
  });

  it("leaves out the entries of modules that are off", () => {
    const active = MODULES.filter(
      (module) => module.id !== "logbook" && module.id !== "projects" && module.id !== "handbook",
    );
    expect(labels(navigationFor(active, "admin", "en"))).toEqual([
      ["Hub", ["Overview", "My tasks", "People"]],
      ["Administration", ["Access", "AI model", "Modules", "Service tokens", "AI activity", "Audit log"]],
    ]);
  });

  it("uses each shortcut once", () => {
    const shortcuts = navigationFor(MODULES, "admin", "en").flatMap((group) =>
      group.items.flatMap((item) => item.shortcut ?? []),
    );
    expect(shortcuts).toEqual(["o", "t", "j", "l", "h", "p"]);
  });
});
