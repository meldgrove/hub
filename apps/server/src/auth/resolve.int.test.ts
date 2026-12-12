import { expect, it, vi } from "vitest";
import { createUser, resetDatabase } from "../test/helpers";
import { getDb } from "../db/client";
import { eq } from "drizzle-orm";
import { resetConfigForTests } from "../config";
import { sessions, users } from "../db/schema";
import { resolvePrincipal } from "./resolve";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("./auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  auth: () => ({ api: { getSession } }),
}));

it("requires a new sign-in when a claim-based session is more than a week old", async () => {
  await resetDatabase();
  const user = await createUser("member");
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const [recent, old] = await getDb()
    .insert(sessions)
    .values([
      {
        token: "recent-test-session",
        userId: user.id,
        createdAt: new Date(now - day),
        expiresAt: new Date(now + day),
      },
      {
        token: "old-test-session",
        userId: user.id,
        createdAt: new Date(now - 8 * day),
        expiresAt: new Date(now + day),
      },
    ])
    .returning({ id: sessions.id });
  getSession.mockResolvedValueOnce({ session: recent }).mockResolvedValueOnce({ session: old });

  expect(await resolvePrincipal(getDb(), new Headers())).toMatchObject({ id: user.id, role: "member" });
  expect(await resolvePrincipal(getDb(), new Headers())).toBeNull();
});

it("checks actual directory age on every request even with a renewable Keycloak session", async () => {
  process.env.DIRECTORY = "keycloak";
  resetConfigForTests();
  try {
    await resetDatabase();
    const db = getDb();
    const person = await createUser("member");
    const [session] = await db
      .insert(sessions)
      .values({
        userId: person.id,
        token: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
        createdAt: new Date(Date.now() - 86400000),
      })
      .returning();
    getSession.mockResolvedValue({ session });
    expect(await resolvePrincipal(db, new Headers())).toMatchObject({ id: person.id });
    await db
      .update(users)
      .set({ roleCheckedAt: new Date(Date.now() - 1800001) })
      .where(eq(users.id, person.id));
    expect(await resolvePrincipal(db, new Headers())).toBeNull();
    await db
      .update(users)
      .set({ roleCheckedAt: new Date(), staffDisabled: true })
      .where(eq(users.id, person.id));
    expect(await resolvePrincipal(db, new Headers())).toBeNull();
  } finally {
    getSession.mockReset();
    delete process.env.DIRECTORY;
    resetConfigForTests();
  }
});
