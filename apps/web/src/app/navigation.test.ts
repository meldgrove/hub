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
      ["Hub", ["Overview", "My tasks", "Projects", "Logbook", "People"]],
      [
        "Administration",
        ["Access", "AI model", "Modules", "Service tokens", "Logbook settings", "AI activity", "Audit log"],
      ],
    ]);
    expect(labels(navigationFor(MODULES, "member", "de"))).toEqual([
      ["Hub", ["Übersicht", "Meine Aufgaben", "Projekte", "Logbuch", "Personen"]],
    ]);
  });

  it("leaves out the entries of modules that are off", () => {
    const active = MODULES.filter((module) => module.id !== "logbook" && module.id !== "projects");
    expect(labels(navigationFor(active, "admin", "en"))).toEqual([
      ["Hub", ["Overview", "My tasks", "People"]],
      ["Administration", ["Access", "AI model", "Modules", "Service tokens", "AI activity", "Audit log"]],
    ]);
  });

  it("uses each shortcut once", () => {
    const shortcuts = navigationFor(MODULES, "admin", "en").flatMap((group) =>
      group.items.flatMap((item) => item.shortcut ?? []),
    );
    expect(shortcuts).toEqual(["o", "t", "j", "l", "p"]);
  });
});
