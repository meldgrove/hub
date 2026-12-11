import type { Context, Hono } from "hono";
import type { AppEnv } from "../../../http/env";
import { badRequest, notFound } from "../../../http/errors";

export type Router = Hono<AppEnv>;

export const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);
export const isoRequired = (value: Date) => value.toISOString();

/** The fields of a multipart/form-data request (file uploads). */
export async function multipartBody(c: Context<AppEnv>) {
  return c.req.parseBody().catch(() => {
    throw badRequest("Send the file as multipart/form-data");
  });
}

/** A change set number in the path (404 for anything else). */
export function numberParam(c: Context<AppEnv>, name = "number"): number {
  const value = c.req.param(name) ?? "";
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2_147_483_647) {
    throw notFound();
  }
  return Number(value);
}
