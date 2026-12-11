import { describe, expect, it } from "vitest";
import { EMPTY_SPACE_SCHEMA, parsePageFile } from "@hub/shared/handbook/page";
import type { GitFileState } from "../schema";
import {
  firstHeading,
  markdownFiles,
  pageFileOf,
  pagePathOf,
  passesFilters,
  planImport,
  readFile,
  rewriteLinks,
  ruleMatches,
  valueAt,
  type ImportInput,
  type ImportPlan,
  type LinkContext,
  type TreeEntry,
} from "./import";

const blob = (path: string, sha = `sha-${path}`, size = 100): TreeEntry => ({
  path,
  type: "blob",
  mode: "100644",
  sha,
  size,
});
const folder = (path: string): TreeEntry => ({ path, type: "tree", mode: "040000", sha: `tree-${path}` });

describe("markdownFiles", () => {
  it("takes Markdown files below the directory, without hidden ones and links", () => {
    const tree = [
      blob("README.md"),
      blob("docs/guide.md"),
      blob("docs/Setup.MARKDOWN"),
      blob("docs/image.png"),
      blob("docs/.drafts/secret.md"),
      blob("docs/.hidden.md"),
      { ...blob("docs/link.md"), mode: "120000" },
      folder("docs"),
      { path: "docs/vendor", type: "commit", mode: "160000", sha: "x" } as TreeEntry,
    ];
    expect(markdownFiles(tree, "").map((entry) => entry.path)).toEqual([
      "README.md",
      "docs/Setup.MARKDOWN",
      "docs/guide.md",
    ]);
    expect(markdownFiles(tree, "docs").map((entry) => entry.path)).toEqual([
      "docs/Setup.MARKDOWN",
      "docs/guide.md",
    ]);
  });
});

describe("pagePathOf", () => {
  it("makes a slug of each segment and drops the extension", () => {
    expect(pagePathOf("docs/Getting Started/VPN Setup.md", "docs", "handbook")).toMatchObject({
      path: "getting-started/vpn-setup",
      folders: [["getting-started", "Getting Started"]],
      fallbackTitle: "VPN Setup",
    });
  });

  it("takes index.md and README.md as their folder's page, the top one as `home`", () => {
    expect(pagePathOf("docs/onboarding/README.md", "docs", "handbook")).toMatchObject({
      path: "onboarding",
      folders: [],
      fallbackTitle: "Onboarding",
    });
    expect(pagePathOf("docs/a/b/Index.markdown", "docs", "handbook")).toMatchObject({
      path: "a/b",
      folders: [["a", "A"]],
      fallbackTitle: "B",
    });
    expect(pagePathOf("README.md", "", "it_handbook")).toMatchObject({
      path: "home",
      fallbackTitle: "It handbook",
    });
    expect(pagePathOf("docs/index.md", "docs", "handbook")).toMatchObject({
      path: "home",
      fallbackTitle: "Docs",
    });
  });

  it("refuses paths the Handbook cannot have", () => {
    const deep = `${Array.from({ length: 11 }, (_, index) => `f${index}`).join("/")}/page.md`;
    expect(pagePathOf(deep, "", "repo")).toEqual({
      problem: { reason: "Nested more than 10 levels deep", code: "too_deep", details: { limit: 10 } },
    });
    const long = `${Array.from({ length: 6 }, () => "x".repeat(79)).join("/")}/page.md`;
    expect(pagePathOf(long, "", "repo")).toEqual({
      problem: {
        reason: "Its page path would be longer than 400 characters",
        code: "path_too_long",
        details: { limit: 400 },
      },
    });
  });
});

describe("filters", () => {
  const values = {
    visibility: "public",
    allowed_groups: ["/staff", "/it"],
    agent: { can_answer: false, level: 3 },
    "literal.key": "yes",
  };

  it("reads dotted keys and lists, booleans and numbers as text", () => {
    expect(valueAt(values, "agent.can_answer")).toBe(false);
    expect(valueAt(values, "literal.key")).toBe("yes");
    expect(valueAt(values, "agent.missing")).toBeUndefined();
    expect(ruleMatches(values, { key: "visibility", values: ["public"] })).toBe(true);
    expect(ruleMatches(values, { key: "visibility", values: ["Public"] })).toBe(false);
    expect(ruleMatches(values, { key: "allowed_groups", values: ["/staff"] })).toBe(true);
    expect(ruleMatches(values, { key: "agent.can_answer", values: ["false"] })).toBe(true);
    expect(ruleMatches(values, { key: "agent.level", values: ["3"] })).toBe(true);
    expect(ruleMatches(values, { key: "agent", values: ["[object Object]"] })).toBe(false);
  });

  it("keeps a file that matches an include rule (or there are none) and no exclude rule", () => {
    const itkb = {
      include: [
        { key: "visibility", values: ["public"] },
        { key: "allowed_groups", values: ["/staff"] },
      ],
      exclude: [{ key: "agent.can_answer", values: ["false"] }],
    };
    expect(passesFilters({ visibility: "public" }, itkb)).toBe(true);
    expect(passesFilters({ visibility: "internal", allowed_groups: ["/staff"] }, itkb)).toBe(true);
    expect(passesFilters({ visibility: "internal", allowed_groups: ["/it"] }, itkb)).toBe(false);
    expect(passesFilters({ visibility: "public", agent: { can_answer: false } }, itkb)).toBe(false);
    expect(passesFilters({}, { include: [], exclude: [] })).toBe(true);
    expect(
      passesFilters({ draft: true }, { include: [], exclude: [{ key: "draft", values: ["true"] }] }),
    ).toBe(false);
  });

  it("refuses frontmatter that is not YAML", () => {
    expect(readFile("---\ntitle: [unclosed\n---\nBody\n")).toEqual({
      problem: {
        reason: expect.stringContaining("The frontmatter is not valid YAML"),
        code: "frontmatter_invalid",
      },
    });
    expect(readFile("﻿No frontmatter\n")).toEqual({ values: {}, body: "No frontmatter\n" });
  });
});

describe("pageFileOf", () => {
  const page = (values: Record<string, unknown>, body = "Text.\n", fallbackTitle = "File name") => {
    const result = pageFileOf({ values, body, fallbackTitle }, EMPTY_SPACE_SCHEMA);
    if ("problem" in result) throw new Error(result.problem.reason);
    const parsed = parsePageFile(result.markdown, EMPTY_SPACE_SCHEMA);
    if (!parsed.ok) throw new Error("not a page file");
    return { markdown: result.markdown, ...parsed.page };
  };

  it("keeps only the built-in properties with valid values", () => {
    const result = page({
      title: "VPN",
      description: "How to connect.",
      tags: ["Network", "vpn"],
      owner: "not an address",
      reviewed: "2026-11-02",
      status: "published",
      type: "how-to",
      visibility: "public",
      agent: { can_answer: true },
      search_terms: { nested: true },
    });
    expect(result.frontmatter).toMatchObject({
      title: "VPN",
      description: "How to connect.",
      tags: ["network", "vpn"],
      owner: null,
      reviewed: "2026-11-02",
      status: "active",
      type: null,
      search_terms: [],
      custom: {},
    });
    expect(result.markdown).not.toContain("visibility");
    expect(page({ title: "Old", status: "draft" }).frontmatter.status).toBe("draft");
  });

  it("takes the title from the first heading, else the file name", () => {
    expect(page({}, "Intro\n\n# The *real* title\n\n# Second\n").frontmatter.title).toBe("The real title");
    expect(page({ title: "  " }, "## Only a subheading\n").frontmatter.title).toBe("File name");
    expect(firstHeading("> # Quoted\n")).toBeNull();
  });

  it("keeps the body as it is, syntax only the site understands as text", () => {
    const body =
      '!!! note "Heads up"\n    Indented admonition.\n\n:::tip\nA tip.\n:::\n\n{% include "footer.md" %}\n\n<Tabs>\n  <TabItem value="mac">Mac</TabItem>\n</Tabs>\n';
    expect(page({ title: "Syntax" }, body).body).toBe(body);
  });

  it("names the problem when the Handbook refuses the text", () => {
    const result = pageFileOf(
      { values: { title: "Big" }, body: "x".repeat(500_001), fallbackTitle: "Big" },
      EMPTY_SPACE_SCHEMA,
    );
    expect(result).toEqual({
      problem: { reason: expect.stringContaining("at most 500000 characters"), code: "text_refused" },
    });
  });
});

describe("rewriteLinks", () => {
  const pages = new Map([
    ["docs/vpn.md", "network/vpn"],
    ["docs/network/index.md", "network"],
    ["docs/README.md", "home"],
  ]);
  const context = (file: string): LinkContext => ({
    file,
    space: "it",
    webUrl: "https://github.com",
    repository: "example-org/it-docs",
    branch: "main",
    pageOf: (path) => pages.get(path) ?? (path === "docs/network" ? "network" : null),
    isFolder: (path) => ["docs", "docs/network", "docs/images"].includes(path),
  });

  it("leads links to pages into the Hub and everything else in the repository to GitHub", () => {
    const body = [
      "See [the VPN](vpn.md#on-a-mac), [the network](network/), [start](./README.md) and [setup](setup.md).",
      "",
      '![Diagram](<images/net work.png>) and [a picture](images/net%20work.png "Title").',
      "",
      "[![Badge](images/badge.svg)](vpn.md)",
      "",
      "[Folder](images) · [Root](../) · [Outside](../../x.md) · [Web](https://example.org/a.md) · [Here](#top) · [Absolute](/handbook/it/vpn)",
      "",
      '[ref]: <vpn.md> "VPN"',
      "[logo]: images/logo.png",
      "",
      "![Logo][logo] and [VPN][ref].",
      "",
      "`[code](vpn.md)`",
      "",
      "```",
      "[block](vpn.md)",
      "```",
      "",
    ].join("\n");
    const result = rewriteLinks(body, context("docs/guide.md"));
    expect(result.body).toBe(
      [
        "See [the VPN](/handbook/it/network/vpn#on-a-mac), [the network](/handbook/it/network), [start](/handbook/it/home) and [setup](https://github.com/example-org/it-docs/blob/main/docs/setup.md).",
        "",
        '![Diagram](/api/v1/handbook/spaces/it/git/raw/docs/images/net%20work.png) and [a picture](https://github.com/example-org/it-docs/blob/main/docs/images/net%20work.png "Title").',
        "",
        "[![Badge](/api/v1/handbook/spaces/it/git/raw/docs/images/badge.svg)](/handbook/it/network/vpn)",
        "",
        "[Folder](https://github.com/example-org/it-docs/tree/main/docs/images) · [Root](https://github.com/example-org/it-docs/tree/main) · [Outside](../../x.md) · [Web](https://example.org/a.md) · [Here](#top) · [Absolute](/handbook/it/vpn)",
        "",
        '[ref]: /handbook/it/network/vpn "VPN"',
        "[logo]: /api/v1/handbook/spaces/it/git/raw/docs/images/logo.png",
        "",
        "![Logo][logo] and [VPN][ref].",
        "",
        "`[code](vpn.md)`",
        "",
        "```",
        "[block](vpn.md)",
        "```",
        "",
      ].join("\n"),
    );
    expect(result.targets).toEqual([
      "",
      "docs/README.md",
      "docs/images",
      "docs/images/badge.svg",
      "docs/images/logo.png",
      "docs/images/net work.png",
      "docs/network",
      "docs/setup.md",
      "docs/vpn.md",
    ]);
    expect(result.images).toEqual([
      "docs/images/badge.svg",
      "docs/images/logo.png",
      "docs/images/net work.png",
    ]);
  });

  it("shows images through the Hub, so readers see them also from a private repository", () => {
    const body = [
      "![Dock](images/dock.PNG) ![Photo](../photos/desk.jpeg?raw=true)",
      "",
      "![Icon](images/icon.bmp) ![Folder](images) ![VPN](vpn.md) ![Web](https://example.org/x.png)",
      "",
      "[A link to the dock](images/dock.PNG)",
      "",
    ].join("\n");
    const result = rewriteLinks(body, context("docs/guide.md"));
    expect(result.body).toBe(
      [
        "![Dock](/api/v1/handbook/spaces/it/git/raw/docs/images/dock.PNG) ![Photo](/api/v1/handbook/spaces/it/git/raw/photos/desk.jpeg)",
        "",
        "![Icon](https://github.com/example-org/it-docs/raw/main/docs/images/icon.bmp) ![Folder](https://github.com/example-org/it-docs/tree/main/docs/images) ![VPN](/handbook/it/network/vpn) ![Web](https://example.org/x.png)",
        "",
        "[A link to the dock](https://github.com/example-org/it-docs/blob/main/docs/images/dock.PNG)",
        "",
      ].join("\n"),
    );
    expect(result.images).toEqual(["docs/images/dock.PNG", "photos/desk.jpeg"]);
  });

  it("keeps the part of an image, such as an SVG fragment, in its address in the Hub", () => {
    const result = rewriteLinks("![Part](images/diagram.svg#part)\n", context("docs/guide.md"));
    expect(result.body).toBe("![Part](/api/v1/handbook/spaces/it/git/raw/docs/images/diagram.svg#part)\n");
    expect(result.images).toEqual(["docs/images/diagram.svg"]);
    // A part with characters that would end the link stays in it.
    const bracketed = rewriteLinks("![Part](<images/diagram.svg#a)b c>)\n", context("docs/guide.md"));
    expect(bracketed.body).toBe(
      "![Part](/api/v1/handbook/spaces/it/git/raw/docs/images/diagram.svg#a%29b%20c)\n",
    );
  });

  it("encodes parentheses so the link stays one", () => {
    const result = rewriteLinks("[Notes](notes (old).txt)\n", context("docs/guide.md"));
    expect(result.body).toBe("[Notes](notes (old).txt)\n");
    const bracketed = rewriteLinks("[Notes](<notes (old).txt>)\n", context("docs/guide.md"));
    expect(bracketed.body).toBe(
      "[Notes](https://github.com/example-org/it-docs/blob/main/docs/notes%20%28old%29.txt)\n",
    );
  });
});

describe("planImport", () => {
  type Files = Record<string, string>;

  /** A blob sha from the text: the same text, the same sha. */
  const shaOf = (path: string, text: string) =>
    `${path}#${[...text].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 7)}`;

  function treeOf(files: Files): TreeEntry[] {
    const folders = new Set<string>();
    for (const path of Object.keys(files)) {
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index += 1) folders.add(parts.slice(0, index).join("/"));
    }
    return [
      ...[...folders].map(folder),
      ...Object.entries(files).map(([path, text]) => blob(path, shaOf(path, text), text.length)),
    ];
  }

  /** Runs the plan like the sync: downloads what it asks for, until it settles. */
  function run(files: Files, options: Partial<ImportInput> = {}): { plan: ImportPlan; downloaded: string[] } {
    const tree = options.tree ?? treeOf(files);
    const contents = new Map<string, string | null>();
    const downloaded: string[] = [];
    for (let round = 0; round < 4; round += 1) {
      const result = planImport({
        space: "it",
        webUrl: "https://github.com",
        repository: "example-org/it-docs",
        branch: "main",
        directory: "",
        include: [],
        exclude: [],
        previous: {},
        previousSkipped: [],
        livePaths: new Set(),
        schema: EMPTY_SPACE_SCHEMA,
        ...options,
        tree,
        contents,
      });
      if ("plan" in result) return { plan: result.plan, downloaded: downloaded.sort() };
      for (const entry of result.need) {
        downloaded.push(entry.path);
        contents.set(entry.path, files[entry.path]!);
      }
    }
    throw new Error("did not settle");
  }

  const markdownOf = (plan: ImportPlan, path: string) => {
    const page = plan.pages.get(path);
    if (!page || !("markdown" in page)) throw new Error(`no file for ${path}`);
    return page.markdown;
  };

  const repository: Files = {
    "README.md": "# IT\n\nStart with [the VPN](guides/vpn.md).\n",
    "guides/vpn.md":
      "---\ntitle: VPN\nvisibility: public\n---\n\nSee [Wifi](wifi.md) and [Secret](secret.md).\n",
    "guides/wifi.md": "---\nvisibility: public\n---\n\n# Wifi\n\nConnect.\n",
    "guides/secret.md": "---\ntitle: Secret\nvisibility: internal\n---\n\nAdmins only.\n",
    "guides/Wifi.markdown": "---\nvisibility: public\n---\n\nAnother wifi page.\n",
    "guides/broken.md": "---\ntitle: [oops\n---\n",
    "guides/logo.png": "png",
  };
  const filters = { include: [{ key: "visibility", values: ["public"] }], exclude: [] };

  it("plans pages, folder pages, left-out files and problems", () => {
    const { plan, downloaded } = run(repository, {
      ...filters,
      include: [...filters.include, { key: "title", values: ["IT"] }],
    });
    expect(downloaded).toEqual([
      "README.md",
      "guides/Wifi.markdown",
      "guides/broken.md",
      "guides/secret.md",
      "guides/vpn.md",
      "guides/wifi.md",
    ]);
    // README has no frontmatter, so no rule matches it.
    expect([...plan.pages.keys()].sort()).toEqual(["guides", "guides/vpn", "guides/wifi"]);
    expect(markdownOf(plan, "guides")).toBe("---\ntitle: Guides\n---\n");
    // wifi.md lost the collision: no page, so its link leads to GitHub.
    expect(markdownOf(plan, "guides/vpn")).toContain(
      "See [Wifi](https://github.com/example-org/it-docs/blob/main/guides/wifi.md) and [Secret](https://github.com/example-org/it-docs/blob/main/guides/secret.md).",
    );
    expect(markdownOf(plan, "guides/wifi")).toMatch(/^---\ntitle: Wifi\n---\n/);
    expect(plan.skipped).toEqual([
      {
        file: "guides/broken.md",
        reason: expect.stringContaining("not valid YAML"),
        code: "frontmatter_invalid",
      },
      {
        file: "guides/wifi.md",
        reason: "Another file has the same page path: guides/Wifi.markdown",
        code: "path_taken",
        details: { file: "guides/Wifi.markdown" },
      },
    ]);
    expect(plan.files["guides/secret.md"]).toEqual({ sha: expect.any(String), path: null });
    expect(plan.files["guides/wifi.md"]).toMatchObject({ path: null, collision: true });
    expect(plan.files["guides/vpn.md"]).toMatchObject({
      path: "guides/vpn",
      links: ["guides/secret.md", "guides/wifi.md"],
    });
    expect(plan.files["guides/logo.png"]).toBeUndefined();
  });

  it("downloads only changed files, and pages whose links lead somewhere else now", () => {
    const first = run(repository);
    expect(first.plan.pages.has("home")).toBe(true);
    const livePaths = new Set(first.plan.pages.keys());
    const previous = first.plan.files;

    expect(markdownOf(first.plan, "guides/vpn")).toContain(
      "See [Wifi](https://github.com/example-org/it-docs/blob/main/guides/wifi.md) and [Secret](/handbook/it/guides/secret).",
    );

    // Nothing changed: nothing to download, every page from a file kept.
    const same = run(repository, { previous, previousSkipped: first.plan.skipped, livePaths });
    expect(same.downloaded).toEqual([]);
    expect(same.plan.pages).toEqual(
      new Map([
        ["home", { keep: true }],
        ["guides", { markdown: "---\ntitle: Guides\n---\n" }],
        ["guides/secret", { keep: true }],
        ["guides/vpn", { keep: true }],
        ["guides/wifi", { keep: true }],
      ]),
    );
    expect(same.plan.skipped).toEqual(first.plan.skipped);

    // The winner of the collision goes: the other file takes its path. The secret page goes too:
    // vpn.md, unchanged, links to it, so it is read again and links to GitHub now.
    const next: Files = { ...repository };
    delete next["guides/Wifi.markdown"];
    delete next["guides/secret.md"];
    next["guides/new.md"] = "# New\n";
    next["README.md"] = "# IT handbook\n";
    const second = run(next, { previous, previousSkipped: first.plan.skipped, livePaths });
    expect(second.downloaded).toEqual(["README.md", "guides/new.md", "guides/vpn.md", "guides/wifi.md"]);
    expect([...second.plan.pages.keys()].sort()).toEqual([
      "guides",
      "guides/new",
      "guides/vpn",
      "guides/wifi",
      "home",
    ]);
    expect(markdownOf(second.plan, "guides/vpn")).toContain(
      "See [Wifi](/handbook/it/guides/wifi) and [Secret](https://github.com/example-org/it-docs/blob/main/guides/secret.md).",
    );
    expect(markdownOf(second.plan, "guides/wifi")).toContain("Connect.");
    expect(second.plan.skipped).toEqual([
      { file: "guides/broken.md", reason: expect.any(String), code: "frontmatter_invalid" },
    ]);
  });

  it("notes the images each page shows, also when its file did not change", () => {
    const files: Files = { "guides/vpn.md": "# VPN\n\n![Logo](logo.png)\n", "guides/logo.png": "png" };
    const first = run(files);
    expect(markdownOf(first.plan, "guides/vpn")).toContain(
      "![Logo](/api/v1/handbook/spaces/it/git/raw/guides/logo.png)",
    );
    expect(first.plan.files["guides/vpn.md"]).toMatchObject({
      path: "guides/vpn",
      images: ["guides/logo.png"],
    });
    const again = run(files, { previous: first.plan.files, livePaths: new Set(first.plan.pages.keys()) });
    expect(again.downloaded).toEqual([]);
    expect(again.plan.files["guides/vpn.md"]).toMatchObject({ images: ["guides/logo.png"] });
  });

  it("notes the blob of each image for its ETag, but not of a symbolic link, whose file may change", () => {
    const files: Files = {
      "guides/vpn.md": "# VPN\n\n![Logo](logo.png) ![Icon](icon.png)\n",
      "guides/logo.png": "png",
      "guides/icon.png": "logo.png",
    };
    const tree = treeOf(files).map((entry) =>
      entry.path === "guides/icon.png" ? { ...entry, mode: "120000" } : entry,
    );
    const { plan } = run(files, { tree });
    expect(plan.files["guides/vpn.md"]!.images).toEqual(["guides/icon.png", "guides/logo.png"]);
    expect(plan.files["guides/vpn.md"]!.imageBlobs).toEqual({
      "guides/logo.png": shaOf("guides/logo.png", "png"),
    });
  });

  it("downloads an unchanged file again when its page is missing", () => {
    const first = run({ "a.md": "# A\n" });
    const again = run({ "a.md": "# A\n" }, { previous: first.plan.files, livePaths: new Set() });
    expect(again.downloaded).toEqual(["a.md"]);
  });

  it("keeps the reason of files skipped before", () => {
    const first = run({ "a.md": "---\ntitle: [\n---\n", "b.md": `${"x".repeat(10)}` }, { previous: {} });
    const previous: Record<string, GitFileState> = first.plan.files;
    const again = run(
      { "a.md": "---\ntitle: [\n---\n", "b.md": `${"x".repeat(10)}` },
      { previous, previousSkipped: first.plan.skipped, livePaths: new Set(["b"]) },
    );
    expect(again.downloaded).toEqual([]);
    expect(again.plan.skipped).toEqual(first.plan.skipped);
  });

  it("skips files larger than a page may be, without downloading them", () => {
    const tree = [blob("big.md", "big", 600_000)];
    const result = planImport({
      space: "it",
      webUrl: "https://github.com",
      repository: "example-org/it-docs",
      branch: "main",
      directory: "",
      include: [],
      exclude: [],
      tree,
      previous: {},
      previousSkipped: [],
      livePaths: new Set(),
      contents: new Map(),
      schema: EMPTY_SPACE_SCHEMA,
    });
    if (!("plan" in result)) throw new Error("expected a plan");
    expect(result.plan.pages.size).toBe(0);
    expect(result.plan.skipped).toEqual([
      {
        file: "big.md",
        reason: "Larger than 500000 characters",
        code: "too_large",
        details: { limit: 500000 },
      },
    ]);
  });
});
