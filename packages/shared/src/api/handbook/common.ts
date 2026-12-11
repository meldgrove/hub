import { z } from "zod";
import { idSchema } from "../common";

/** Who did something, as lists and histories show it. */
export const actorSchema = z.object({
  id: idSchema.nullable(),
  name: z.string(),
  email: z.string().nullable(),
});
export type Actor = z.infer<typeof actorSchema>;
