import { z } from "zod";

/*
 * The IT knowledge base's webhook (`POST /api/v1/hooks/itkb`,
 * `docs/it-knowledge-base.md`): a site of Markdown pages that sends its
 * memory export after each deploy. Every page (`page.changed`: the page and
 * its text in chunks, in order), then the IDs of all its pages
 * (`export.completed`): the Hub removes the pages it no longer lists. The
 * same deliveries as Connector's, signed the same way, so the site sends
 * them to the Hub with another address and secret.
 */

const nullableText = (max: number) => z.string().max(max).nullable().optional();

export const itkbPageSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(1000),
  description: nullableText(10_000),
  search_terms: z.array(z.string().max(200)).max(200).default([]),
  page_type: nullableText(40),
  status: z.string().max(40),
  /** `public`, or a page for the groups in `allowed_groups`. */
  visibility: z.string().max(40),
  /** Group paths at the identity provider, e.g. `/staff`. */
  allowed_groups: z.array(z.string().min(1).max(200)).max(50).default([]),
  last_updated: nullableText(40),
  /** The page's file in the site's repository, e.g. `docs/policies/passwords.md`. */
  source_path: nullableText(500),
  /** The page on the site. */
  rendered_url: z.url({ protocol: /^https?$/ }).max(2000),
  agent: z
    .object({
      confidence: nullableText(40),
      /** False: the page may not support answers; the Hub does not keep it. */
      can_answer: z.boolean().nullable().optional(),
      escalation: nullableText(200),
    })
    .nullable()
    .optional(),
});
export type ItkbPage = z.infer<typeof itkbPageSchema>;

export const itkbDeliverySchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("page.changed"),
    page: itkbPageSchema,
    /** The page's text in order, as the export chunked it. */
    chunks: z.array(z.object({ text: z.string().max(200_000) })).max(1000),
  }),
  z.object({
    event: z.literal("export.completed"),
    /** The commit the export was built from. */
    source_version: nullableText(100),
    /** Every page of the export; the Hub removes the others. */
    page_ids: z.array(z.string().min(1).max(200)).min(1).max(10_000),
  }),
]);
export type ItkbDelivery = z.infer<typeof itkbDeliverySchema>;

/** What the webhook answers to a delivery it took. */
export const itkbReceiptSchema = z.object({ ok: z.literal(true), message: z.string() });
export type ItkbReceipt = z.infer<typeof itkbReceiptSchema>;
