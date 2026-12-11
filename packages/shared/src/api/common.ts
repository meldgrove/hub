import { z } from "zod";

export const idSchema = z.uuid();

/** Every error response: `{ error: { code, message, fields? } }`. Messages are shown to people. */
export const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});
export type ErrorBody = z.infer<typeof errorBodySchema>;

/** Optional text: blank becomes null. */
export const nullableText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(max).nullable(),
  );

// ---------------------------------------------------------------------------
// Input building blocks. Form values are strings and lists; blanks become
// empty texts or null.
// ---------------------------------------------------------------------------

export const requiredText = (max: number) => z.string().trim().min(1).max(max);

/** Optional text that is stored as "" when left empty. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value ?? "");

const blankToNull = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.trim() === "") ? null : value;

export const optionalDate = z.preprocess(blankToNull, z.iso.date().nullable());
export const optionalId = z.preprocess(blankToNull, idSchema.nullable());

export const idList = (max: number) =>
  z
    .array(idSchema)
    .max(max)
    .optional()
    .transform((values) => [...new Set(values ?? [])]);

/** Web addresses, one per item; blanks and repeats are dropped. */
export const linkList = (max: number) =>
  z
    .array(z.string())
    .optional()
    .transform((values) => [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))])
    .pipe(
      z
        .array(z.url({ protocol: /^https?$/, error: "Enter full addresses, e.g. https://example.org" }))
        .max(max),
    );

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const okSchema = z.object({ ok: z.literal(true) });

/** Result of a check (the directory). */
export const checkResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  latencyMs: z.number().int().nullable(),
});
export type CheckResult = z.infer<typeof checkResultSchema>;
