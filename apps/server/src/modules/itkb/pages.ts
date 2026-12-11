import { eq, notInArray } from "drizzle-orm";
import type { ItkbPage } from "@hub/shared/api/itkb";
import { config } from "../../config";
import type { DbOrTx } from "../../db/client";
import { normalizeGroup } from "../../directory/groups";
import { noteChanged } from "../../knowledge/source";
import { itkbPages } from "./schema";

/** The module's ID: the source of its documents in the shared index. */
export const SOURCE = "itkb";

/** The groups whose pages every member may read (ITKB_GROUPS). */
function everyonesGroups(): Set<string> {
  return new Set(config().itkbGroups.map(normalizeGroup));
}

/**
 * Whether every member of the Hub may read the page: a public page, or one
 * for a group in ITKB_GROUPS (the site's group of all staff). Pages only
 * for other groups (operators) stay on the site.
 */
export function forEveryone(page: Pick<ItkbPage, "visibility" | "allowed_groups">): boolean {
  if (page.visibility === "public") return true;
  const groups = everyonesGroups();
  return page.allowed_groups.some((group) => groups.has(normalizeGroup(group)));
}

/** The section of a page: its folder below `docs/` (`docs/policies/passwords.md` → `policies`). */
function sectionOf(sourcePath: string | null | undefined): string | null {
  const parts = (sourcePath ?? "").split("/").filter(Boolean);
  return parts[0] === "docs" && parts.length > 2 ? parts[1]! : null;
}

function statusOf(page: ItkbPage): string | null {
  if (page.status === "deprecated" || page.agent?.confidence === "deprecated") return "deprecated";
  if (page.agent?.confidence === "draft") return "draft guidance";
  return null;
}

function dateOf(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Stores a page the site sent, or removes it when it is not for everyone or
 * not meant for answers (`agent.can_answer: false`). Queues it for the
 * shared index in the same transaction. True when the page is kept.
 */
export async function receivePage(db: DbOrTx, page: ItkbPage, chunks: { text: string }[]): Promise<boolean> {
  const keep = page.agent?.can_answer !== false && forEveryone(page);
  return db.transaction(async (tx) => {
    if (!keep) {
      const removed = await tx
        .delete(itkbPages)
        .where(eq(itkbPages.id, page.id))
        .returning({ id: itkbPages.id });
      if (removed.length > 0) await noteChanged(tx, SOURCE, page.id);
      return false;
    }
    const description = page.description?.trim() ?? "";
    const text = chunks
      .map((chunk) => chunk.text.trim())
      .filter(Boolean)
      .join("\n\n");
    const row = {
      title: page.title,
      url: page.rendered_url,
      summary: description,
      body: text || [`# ${page.title}`, description].filter(Boolean).join("\n\n"),
      status: statusOf(page),
      section: sectionOf(page.source_path),
      pageType: page.page_type ?? null,
      searchTerms: page.search_terms.map((term) => term.trim()).filter(Boolean),
      escalation: page.agent?.escalation?.trim() || null,
      lastUpdated: dateOf(page.last_updated),
      receivedAt: new Date(),
    };
    await tx
      .insert(itkbPages)
      .values({ id: page.id, ...row })
      .onConflictDoUpdate({ target: itkbPages.id, set: row });
    await noteChanged(tx, SOURCE, page.id);
    return true;
  });
}

/** Removes the pages the site no longer lists. Returns how many. */
export async function keepOnly(db: DbOrTx, pageIds: string[]): Promise<number> {
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(itkbPages)
      .where(notInArray(itkbPages.id, pageIds))
      .returning({ id: itkbPages.id });
    for (const { id } of removed) await noteChanged(tx, SOURCE, id);
    return removed.length;
  });
}
