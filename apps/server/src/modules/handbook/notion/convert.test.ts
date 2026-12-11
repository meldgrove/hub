import { describe, expect, it } from "vitest";
import { EMPTY_SPACE_SCHEMA, parsePageFile } from "@hub/shared/handbook/page";
import { convertCallouts, convertNotionExport, linkedFiles, parseCsv, type ExportEntry } from "./convert";

const TOP = "a".repeat(32);
const EXPENSES = "b".repeat(32);
const TRAVEL = "c".repeat(32);
const VENDORS = "d".repeat(32);
const ACME = "e".repeat(32);

const text = (value: string) => new TextEncoder().encode(value);
const entry = (path: string, value: string | Uint8Array): ExportEntry => ({
  path,
  data: typeof value === "string" ? text(value) : value,
});
const link = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** An export of one page as Notion writes it; `ids` puts Notion's IDs into folder names (older exports). */
function exportOf({ ids }: { ids: boolean }): ExportEntry[] {
  const top = `Team Guide ${TOP}`;
  const topFolder = ids ? top : "Team Guide";
  const expensesName = ids ? `Expenses ${EXPENSES}` : "Expenses";
  const expensesFolder = `${topFolder}/${expensesName}`;
  const vendorsFolder = `${topFolder}/${ids ? `Vendors ${VENDORS}` : "Vendors"}`;
  return [
    entry(
      `${top}.md`,
      [
        "# Team Guide",
        "",
        "How we handle money and contracts.",
        "",
        `[Expenses](${link(`${topFolder}/Expenses ${EXPENSES}.md`)})`,
        "",
        `[Vendors](${link(`${topFolder}/Vendors ${VENDORS}.csv`)})`,
        "",
        "<aside>",
        "💡 Ask the finance team when in doubt.",
        "",
        "</aside>",
        "",
      ].join("\n"),
    ),
    entry(
      `${topFolder}/Expenses ${EXPENSES}.md`,
      [
        "# Expenses",
        "",
        `![receipt.png](${link(`${expensesName}/receipt.png`)})`,
        "",
        `See [Travel](${link(`${expensesName}/Travel ${TRAVEL}.md`)}) and the [form](${link(`${expensesName}/Expense form.pdf`)}).`,
        "",
        `Back to the [guide](https://www.notion.so/example/Team-Guide-${TOP}?pvs=21).`,
        "",
        `Elsewhere: [Policies](https://www.notion.so/example/Policies-${"f".repeat(32)}).`,
        "",
        "```",
        "<b>code stays</b>",
        "```",
      ].join("\n"),
    ),
    entry(`${expensesFolder}/receipt.png`, new Uint8Array([137, 80, 78, 71])),
    entry(`${expensesFolder}/Expense form.pdf`, text("%PDF-1.4")),
    entry(`${expensesFolder}/Travel ${TRAVEL}.md`, "# Travel\n\nTrains first.\n"),
    entry(`${topFolder}/Vendors ${VENDORS}.csv`, "\uFEFFName,Status,Notes\nAcme,Active,Default view only\n"),
    entry(
      `${topFolder}/Vendors ${VENDORS}_all.csv`,
      '\uFEFFName,Status,Notes\nAcme,Active,"Pays in 30 days, | net"\nGlobex,Ended,\n',
    ),
    entry(
      `${vendorsFolder}/Acme ${ACME}.md`,
      "# Acme\n\nStatus: Active\nNotes: Pays in 30 days\n\nContract renewed every year.\n",
    ),
  ];
}

const files = new Map([
  ["receipt", "/api/v1/handbook/files/11111111-1111-4111-8111-111111111111/receipt.png"],
  ["form", "/api/v1/handbook/files/22222222-2222-4222-8222-222222222222/Expense%20form.pdf"],
]);

function convert(entries: ExportEntry[]) {
  const linked = linkedFiles(entries);
  const fileUrls = new Map(
    linked.map((path) => [path, path.endsWith(".png") ? files.get("receipt")! : files.get("form")!]),
  );
  return convertNotionExport(entries, { space: "finance", schema: EMPTY_SPACE_SCHEMA, fileUrls });
}

const bodyOf = (markdown: string) => {
  const parsed = parsePageFile(markdown, EMPTY_SPACE_SCHEMA);
  if (!parsed.ok) throw new Error("invalid page");
  return parsed.page;
};

describe.each([true, false])("a Notion export (IDs in folder names: %s)", (ids) => {
  const result = convert(exportOf({ ids }));
  const page = (path: string) => {
    const found = result.pages.find((candidate) => candidate.path === path);
    if (!found) throw new Error(`no page ${path}`);
    return bodyOf(found.markdown);
  };

  it("keeps the tree: the top page is home, its subpages the top-level pages", () => {
    expect(result.pages.map((item) => [item.path, item.title])).toEqual([
      ["home", "Team Guide"],
      ["expenses", "Expenses"],
      ["expenses/travel", "Travel"],
      ["vendors", "Vendors"],
      ["vendors/acme", "Acme"],
    ]);
    expect(result.skipped).toEqual([]);
  });

  it("takes the title from the heading and leaves the heading out of the text", () => {
    expect(page("expenses/travel")).toMatchObject({
      frontmatter: { title: "Travel" },
      body: "Trains first.\n",
    });
  });

  it("links pages, databases, uploads and Notion addresses of the export to the Hub", () => {
    expect(page("home").body).toContain("[Expenses](/handbook/finance/expenses)");
    expect(page("home").body).toContain("[Vendors](/handbook/finance/vendors)");
    const expenses = page("expenses").body;
    expect(expenses).toContain(`![receipt.png](${files.get("receipt")})`);
    expect(expenses).toContain(`[form](${files.get("form")})`);
    expect(expenses).toContain("[Travel](/handbook/finance/expenses/travel)");
    expect(expenses).toContain("[guide](/handbook/finance/home)");
  });

  it("keeps links to Notion pages outside the export, and reports them", () => {
    expect(page("expenses").body).toContain(`(https://www.notion.so/example/Policies-${"f".repeat(32)})`);
    expect(result.unresolved).toEqual([
      {
        source: expect.stringContaining(`Expenses ${EXPENSES}.md`),
        reason: `A Notion page outside the export: https://www.notion.so/example/Policies-${"f".repeat(32)}`,
      },
    ]);
  });

  it("turns callouts into callouts and reports no HTML outside code", () => {
    expect(page("home").body).toContain("> [!TIP]\n> 💡 Ask the finance team when in doubt.");
    expect(result.html).toEqual([]);
  });

  it("turns a database into a table of every row, each linked to its page", () => {
    expect(page("vendors").body).toBe(
      [
        "| Name | Status | Notes |",
        "| --- | --- | --- |",
        "| [Acme](/handbook/finance/vendors/acme) | Active | Pays in 30 days, \\| net |",
        "| Globex | Ended |  |",
        "",
      ].join("\n"),
    );
  });

  it("shows a row's properties as a table above its text", () => {
    expect(page("vendors/acme").body).toBe(
      [
        "| Property | Value |",
        "| --- | --- |",
        "| Status | Active |",
        "| Notes | Pays in 30 days |",
        "",
        "Contract renewed every year.",
        "",
      ].join("\n"),
    );
  });

  it("names the images and attachments the pages link to", () => {
    expect(linkedFiles(exportOf({ ids })).map((path) => path.split("/").pop())).toEqual([
      "Expense form.pdf",
      "receipt.png",
    ]);
  });
});

describe("convertNotionExport", () => {
  it("imports several top pages side by side, with distinct paths for equal titles", () => {
    const result = convert([
      entry(`Notes ${"1".repeat(32)}.md`, "# Notes\n\nOne\n"),
      entry(`Notes ${"2".repeat(32)}.md`, "# Notes\n\nTwo\n"),
    ]);
    expect(result.pages.map((page) => page.path)).toEqual(["notes", "notes-2"]);
  });

  it("opens a folder that only wraps the export", () => {
    const result = convert([entry(`Export-123/Notes ${"1".repeat(32)}.md`, "# Notes\n")]);
    expect(result.pages.map((page) => page.path)).toEqual(["home"]);
  });

  it("leaves out pages nested too deep, with the pages below them", () => {
    const entries: ExportEntry[] = [];
    let folder = "";
    for (let depth = 0; depth < 12; depth += 1) {
      const name = `Level ${depth} ${String(depth).padStart(32, "0")}`;
      entries.push(entry(`${folder}${name}.md`, `# Level ${depth}\n`));
      folder = `${folder}${name}/`;
    }
    const result = convert(entries);
    expect(result.pages.map((page) => page.path.split("/").length)).toEqual([
      1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(result.skipped).toEqual([
      { source: expect.stringContaining("Level 11"), reason: expect.stringContaining("Nested more than 10") },
    ]);
  });

  it("leaves out pages whose address would be too long, with the pages below them", () => {
    const entries: ExportEntry[] = [];
    let folder = "";
    for (let depth = 0; depth < 7; depth += 1) {
      const title = `Level ${depth} ${"word ".repeat(15).trim()}`;
      const name = `${title} ${String(depth).padStart(32, "0")}`;
      entries.push(entry(`${folder}${name}.md`, `# ${title}\n`));
      folder = `${folder}${name}/`;
    }
    const result = convert(entries);
    expect(result.pages.every((page) => page.path.length <= 400)).toBe(true);
    expect(result.pages).toHaveLength(5);
    expect(result.skipped).toEqual([
      {
        source: expect.stringContaining("Level 5"),
        reason: expect.stringContaining("longer than 400 characters"),
      },
    ]);
  });

  it("reports pages with HTML and files that are not in the export", () => {
    const result = convert([
      entry(`Notes ${"1".repeat(32)}.md`, "# Notes\n\n<span style='color:red'>Red</span> [x](missing.pdf)\n"),
    ]);
    expect(result.html).toEqual([`Notes ${"1".repeat(32)}.md`]);
    expect(result.unresolved).toEqual([
      { source: `Notes ${"1".repeat(32)}.md`, reason: "A file that is not in the export: missing.pdf" },
    ]);
  });

  it("leaves out files that are not UTF-8", () => {
    const result = convert([
      entry(`Notes ${"1".repeat(32)}.md`, "# Notes\n"),
      entry(`Notes ${"1".repeat(32)}/Bad ${"2".repeat(32)}.md`, new Uint8Array([0xff, 0xfe, 0x00])),
    ]);
    expect(result.skipped).toEqual([{ source: expect.stringContaining("Bad"), reason: "Not UTF-8 text" }]);
  });
});

describe("convertCallouts", () => {
  it("chooses the kind by the icon and quotes every line", () => {
    expect(convertCallouts("<aside>\n⚠️ Careful\n\n- one\n</aside>")).toBe(
      "> [!WARNING]\n> ⚠️ Careful\n>\n> - one",
    );
    expect(convertCallouts("<aside>\nPlain\n</aside>")).toBe("> [!NOTE]\n> Plain");
  });
});

describe("parseCsv", () => {
  it("reads quoted cells with commas, quotes and line breaks", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
  });
});
