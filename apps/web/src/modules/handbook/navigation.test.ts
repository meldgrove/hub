import { describe, expect, it } from "vitest";
import { handbookCrumbs, placeOf } from "./navigation";

const labels = {
  changes: "Change sets",
  tags: "Tags",
  spaceScreens: { settings: "Settings", trash: "Trash" },
  history: "History",
  revision: (number: number) => `Revision ${number}`,
};
const page = {
  id: "0b5c6a7e-0000-4000-8000-000000000001",
  space: "it",
  spaceName: "IT and devices",
  path: "network/vpn/setup",
  title: "Set up the VPN",
  breadcrumbs: [
    { id: "0b5c6a7e-0000-4000-8000-000000000002", space: "it", path: "network", title: "Network" },
    { id: "0b5c6a7e-0000-4000-8000-000000000003", space: "it", path: "network/vpn", title: "VPN" },
  ],
};
const space = { slug: "it", name: "IT and devices" };
const crumbs = (pathname: string, data: Partial<Parameters<typeof handbookCrumbs>[1]> = {}) =>
  handbookCrumbs(pathname, { labels, ...data });

describe("placeOf", () => {
  it("tells a space, its own screens, its pages, a page's history and the Handbook's screens apart", () => {
    expect(placeOf("/handbook/it")).toEqual({ kind: "space", space: "it" });
    expect(placeOf("/handbook/it/")).toEqual({ kind: "space", space: "it" });
    expect(placeOf("/handbook/it/-/settings")).toEqual({ kind: "space", space: "it", screen: "settings" });
    expect(placeOf("/handbook/it/network/vpn")).toEqual({ kind: "page", space: "it", path: "network/vpn" });
    expect(placeOf(`/handbook/pages/${page.id}/history`)).toEqual({ kind: "history", pageId: page.id });
    expect(placeOf(`/handbook/pages/${page.id}/history/3`)).toEqual({
      kind: "history",
      pageId: page.id,
      revision: 3,
    });
    expect(placeOf("/handbook/changes/12")).toEqual({ kind: "screen", screen: "changes", rest: "12" });
    expect(placeOf("/handbook/tags")).toEqual({ kind: "screen", screen: "tags", rest: "" });
    expect(placeOf("/handbook")).toBeNull();
    expect(placeOf("/logbook")).toBeNull();
  });
});

describe("handbookCrumbs", () => {
  it("adds nothing on the Handbook's start page", () => {
    expect(crumbs("/handbook")).toEqual([]);
  });

  it("names change sets and tags, and leads back from one", () => {
    expect(crumbs("/handbook/changes")).toEqual([{ label: "Change sets" }]);
    expect(crumbs("/handbook/changes/12")).toEqual([
      { label: "Change sets", href: "/handbook/changes" },
      { label: "#12" },
    ]);
    expect(crumbs("/handbook/tags/on%20call")).toEqual([
      { label: "Tags", href: "/handbook/tags" },
      { label: "on call" },
    ]);
  });

  it("names a space and its own screens once the space is loaded", () => {
    expect(crumbs("/handbook/it", { space })).toEqual([{ label: "IT and devices" }]);
    expect(crumbs("/handbook/it/-/trash", { space })).toEqual([
      { label: "IT and devices", href: "/handbook/it" },
      { label: "Trash" },
    ]);
    expect(crumbs("/handbook/it")).toEqual([]);
  });

  it("leads from the space through the pages above to the page", () => {
    expect(crumbs("/handbook/it/network/vpn/setup", { page })).toEqual([
      { label: "IT and devices", href: "/handbook/it" },
      { label: "Network", href: "/handbook/it/network" },
      { label: "VPN", href: "/handbook/it/network/vpn" },
      { label: "Set up the VPN" },
    ]);
    // While the page loads: its space.
    expect(crumbs("/handbook/it/network/vpn/setup", { space })).toEqual([
      { label: "IT and devices", href: "/handbook/it" },
    ]);
  });

  it("leads to a page's history and its revisions", () => {
    expect(crumbs(`/handbook/pages/${page.id}/history`, { page }).slice(-2)).toEqual([
      { label: "Set up the VPN", href: "/handbook/it/network/vpn/setup" },
      { label: "History" },
    ]);
    expect(crumbs(`/handbook/pages/${page.id}/history/3`, { page }).slice(-2)).toEqual([
      { label: "History", href: `/handbook/pages/${page.id}/history` },
      { label: "Revision 3" },
    ]);
    expect(crumbs(`/handbook/pages/${page.id}/history`)).toEqual([]);
  });
});
