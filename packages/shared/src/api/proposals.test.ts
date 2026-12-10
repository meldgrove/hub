import { describe, expect, it } from "vitest";
import { changeDeciderSchema, goSchema, resolveSchema } from "./proposals";

const ID = "00000000-0000-4000-8000-000000000001";

describe("optional public texts", () => {
  it("need the personal-data confirmation only when there is a text", () => {
    expect(resolveSchema.safeParse({}).success).toBe(true);
    expect(resolveSchema.safeParse({ note: "Covered by the rota." }).success).toBe(false);
    expect(
      resolveSchema.safeParse({ note: "Covered by the rota.", personalDataConfirmed: true }).success,
    ).toBe(true);
    expect(changeDeciderSchema.safeParse({ deciderId: ID }).success).toBe(true);
    expect(changeDeciderSchema.safeParse({ deciderId: ID, reason: "On leave" }).success).toBe(false);
    expect(goSchema.safeParse({ version: 2, text: "Fine by me" }).success).toBe(false);
  });
});
