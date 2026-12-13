import { describe, expect, it } from "vitest";
import { MODULES } from "@/modules";
import { adminNavigationFor, breadcrumbsFor, navigationFor } from "./navigation";

const items = [
  { label: "Overview", href: "/" },
  { label: "Handbook", href: "/handbook" },
  { label: "Access", href: "/admin/access" },
];

describe("breadcrumbsFor", () => {
  it("names the sidebar page itself", () => {
    expect(breadcrumbsFor("/", items)).toEqual([{ label: "Overview" }]);
    expect(breadcrumbsFor("/admin/access", items)).toEqual([{ label: "Access" }]);
  });

  it("leads back from a page below a sidebar page", () => {
    expect(breadcrumbsFor("/handbook/123", items)).toEqual([{ label: "Handbook", href: "/handbook" }]);
  });

  it("adds the steps a page names below its sidebar page", () => {
    const below = [{ label: "IT", href: "/handbook/it" }, { label: "Laptop" }];
    expect(breadcrumbsFor("/handbook/it/laptop", items, below)).toEqual([
      { label: "Handbook", href: "/handbook" },
      ...below,
    ]);
    expect(breadcrumbsFor("/handbook", items, below)).toEqual([{ label: "Handbook" }]);
    expect(breadcrumbsFor("/elsewhere", items, below)).toEqual([]);
  });

  it("has nothing for pages outside the sidebar", () => {
    expect(breadcrumbsFor("/settings", items)).toEqual([]);
    expect(breadcrumbsFor("/handbook-old", items)).toEqual([]);
  });
});

describe("navigationFor", () => {
  const labels = (groups: ReturnType<typeof navigationFor>) =>
    groups.map((group) => [group.label, group.items.map((item) => item.label)]);

  it("orders the entries of every module, without the administration", () => {
    expect(labels(navigationFor(MODULES, "admin", "en"))).toEqual([
      ["Hub", ["Overview", "My tasks", "Meetings", "Logbook", "Handbook"]],
    ]);
    expect(labels(navigationFor(MODULES, "member", "de"))).toEqual([
      ["Hub", ["Übersicht", "Meine Aufgaben", "Meetings", "Logbuch", "Handbuch"]],
    ]);
  });

  it("leaves out the entries of modules that are off", () => {
    const active = MODULES.filter((module) => !["logbook", "meetings", "handbook"].includes(module.id));
    expect(labels(navigationFor(active, "admin", "en"))).toEqual([["Hub", ["Overview", "My tasks"]]]);
  });

  it("uses each shortcut once", () => {
    const shortcuts = navigationFor(MODULES, "admin", "en").flatMap((group) =>
      group.items.flatMap((item) => item.shortcut ?? []),
    );
    expect(shortcuts).toEqual(["o", "t", "m", "l", "h"]);
  });
});

describe("adminNavigationFor", () => {
  const labels = (groups: ReturnType<typeof adminNavigationFor>) =>
    groups.flatMap((group) => group.items.map((item) => item.label));

  it("shows only the administration pages the person's role can open", () => {
    expect(labels(adminNavigationFor(MODULES, "admin", "en"))).toEqual([
      "Access",
      "Modules",
      "Logbook settings",
      "Meetings settings",
      "Handbook spaces",
    ]);
    expect(labels(adminNavigationFor(MODULES, "superadmin", "en"))).toEqual([
      "Access",
      "AI model",
      "Modules",
      "Service tokens",
      "App switcher",
      "Updates",
      "Logbook settings",
      "Meetings settings",
      "Handbook spaces",
      "CRM contacts",
      "AI activity",
      "Audit log",
    ]);
    expect(adminNavigationFor(MODULES, "member", "en")).toEqual([]);
    expect(adminNavigationFor(MODULES, null, "en")).toEqual([]);
  });

  it("leaves out the entries of modules that are off", () => {
    const active = MODULES.filter(
      (module) => !["logbook", "meetings", "handbook", "connections"].includes(module.id),
    );
    expect(labels(adminNavigationFor(active, "superadmin", "de"))).toEqual([
      "Zugriff",
      "KI-Modell",
      "Module",
      "Service-Tokens",
      "App-Wechsel",
      "Updates",
      "KI-Aktivität",
      "Protokoll",
    ]);
  });

  it("has no shortcuts", () => {
    const items = adminNavigationFor(MODULES, "admin", "en").flatMap((group) => group.items);
    expect(items.filter((item) => item.shortcut)).toEqual([]);
  });
});
