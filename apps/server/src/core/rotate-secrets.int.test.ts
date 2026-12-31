import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../cli";
import { resetConfigForTests } from "../config";
import { closeDb, getDb, getPool } from "../db/client";
import { createUser, resetDatabase } from "../test/helpers";
import { decryptSecret, encryptSecret } from "./crypto";
import { envelope, FORMATS, parseKeys } from "./envelope";
import { getSetting, putSetting } from "./settings";

const OLD = process.env.ENCRYPTION_KEY!;
const NEW = Buffer.alloc(32, 8).toString("base64");

function useKeys(value: string) {
  process.env.ENCRYPTION_KEY = value;
  resetConfigForTests();
}

/** Every value of `encryptSecret` in the database, as `table.column: text`, read by looking at every column. */
async function sealedValues() {
  const { rows: columns } = await getPool().query<{ table: string; column: string }>(
    `SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns
     WHERE table_schema = 'public' AND data_type IN ('text', 'jsonb')`,
  );
  const found: string[] = [];
  for (const { table, column } of columns) {
    const { rows } = await getPool().query<{ value: string }>(
      `SELECT "${column}"::text AS value FROM "${table}" WHERE "${column}"::text ~ 'v[12]:'`,
    );
    for (const { value } of rows)
      for (const [stored] of value.matchAll(/v[12]:[\w+/=:-]+/g)) found.push(`${table}.${column} ${stored}`);
  }
  return found.toSorted();
}

async function seed() {
  const user = await createUser("member");
  await putSetting(getDb(), "ai", {
    model: "example",
    apiKey: encryptSecret("ai key"),
    nested: [{ limit: 5 }],
  });
  await getPool().query(
    `INSERT INTO sessions (id, token, user_id, expires_at, native_logout_hint) VALUES (gen_random_uuid(), 't', $1, now(), $2)`,
    [user.id, encryptSecret("logout hint")],
  );
  await getPool().query(
    `INSERT INTO connections (user_id, provider, account_id, account_name, access_token, refresh_token)
     VALUES ($1, 'google', 'a', 'a@example.org', $2, $3), ($1, 'notion', 'b', 'Example', $4, NULL)`,
    [user.id, encryptSecret("access"), encryptSecret("refresh"), encryptSecret("notion")],
  );
  await getPool().query(
    `INSERT INTO connection_requests (state, user_id, provider, code_verifier, expires_at) VALUES ('s', $1, 'google', $2, now())`,
    [user.id, encryptSecret("verifier")],
  );
  await getPool().query(
    `INSERT INTO switcher_pairs (id, origin, peer, issuer, proof) VALUES ('crm', 'o', 'p', 'i', $1)`,
    [encryptSecret("proof")],
  );
  await getPool().query(
    `INSERT INTO app_switch_links (session_id, kind, origin, peer, digest, expires_at, proof)
     SELECT id, kind, 'o', 'p', kind, now(), proof FROM sessions, (VALUES ('a', $1), ('b', 'plain challenge')) AS links (kind, proof)`,
    [encryptSecret("link")],
  );
}

async function rotate() {
  let output = "";
  const write = (chunk: unknown) => ((output += String(chunk)), true);
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, "write").mockImplementation(write),
  );
  const code = await runCli(["rotate-secrets"]).finally(() => spies.forEach((spy) => spy.mockRestore()));
  return { code, output };
}

describe("rotate-secrets", () => {
  beforeEach(resetDatabase);
  afterEach(() => useKeys(OLD));
  afterAll(closeDb);

  it("moves every stored credential to the first key, so the old one can go", async () => {
    await seed();
    const before = await sealedValues();
    expect(before).toHaveLength(8);
    useKeys(`${NEW},${OLD}`);
    expect(await rotate()).toMatchObject({ code: 0, output: expect.stringContaining("Encrypted again: 8.") });
    expect(await rotate()).toMatchObject({ code: 0, output: expect.stringContaining("Encrypted again: 0.") });
    useKeys(NEW);
    const after = await sealedValues();
    expect(after).toHaveLength(8);
    for (const line of after) expect(() => decryptSecret(line.split(" ")[1]!)).not.toThrow();
    const setting = await getSetting(getDb(), "ai");
    expect(setting).toMatchObject({ model: "example", nested: [{ limit: 5 }] });
    expect(decryptSecret(String(setting!.apiKey))).toBe("ai key");
  });

  it("moves a credential of an earlier format to the one written now", async () => {
    await seed();
    const [key] = parseKeys(OLD);
    const earlier = envelope(FORMATS, "v1");
    const value = JSON.stringify({ apiKey: earlier.encrypt([key!], "ai key") });
    await getPool().query("UPDATE settings SET value = $1 WHERE key = 'ai'", [value]);
    expect((await rotate()).output).toContain("Encrypted again: 1.");
    expect(decryptSecret(String((await getSetting(getDb(), "ai"))!.apiKey))).toBe("ai key");
  });

  it("saves a kept credential with the first key", async () => {
    const kept = { apiKey: encryptSecret("kept") };
    useKeys(`${NEW},${OLD}`);
    await putSetting(getDb(), "ai", kept);
    useKeys(NEW);
    expect(decryptSecret(String((await getSetting(getDb(), "ai"))!.apiKey))).toBe("kept");
  });

  it("names what no key opens, and leaves it", async () => {
    await seed();
    const before = await sealedValues();
    useKeys(NEW);
    const { code, output } = await rotate();
    expect(code).toBe(1);
    expect(output).toContain("Cannot be read: 1 in settings.value.");
    expect(output).not.toContain("sessions");
    expect(await sealedValues()).toEqual(before);
  });

  it("reports a damaged credential and an unknown format, but no other text", async () => {
    const sealed = envelope(FORMATS, "v2").encrypt(parseKeys(OLD), "ai key");
    await putSetting(getDb(), "ai", { model: "v1:ops:eu:team", apiKey: "" });
    expect(await rotate()).toMatchObject({ code: 0 });
    for (const apiKey of [
      "v9:later",
      "https://example.org",
      `${sealed.slice(0, 30)}\n${sealed.slice(30)}`,
      sealed.slice(1),
    ]) {
      await putSetting(getDb(), "ai", { model: "v1:ops:eu:team", apiKey });
      expect(await rotate()).toMatchObject({
        code: 1,
        output: expect.stringContaining("Cannot be read: 1 in settings.value."),
      });
    }
  });

  it("leaves a refresh token alone while its exchange runs", async () => {
    await seed();
    await getPool().query("UPDATE connections SET refreshing_until = now() + interval '1 minute'");
    useKeys(`${NEW},${OLD}`);
    expect(await rotate()).toMatchObject({ code: 1, output: expect.stringContaining("In use") });
    await getPool().query("UPDATE connections SET refreshing_until = NULL");
    expect(await rotate()).toMatchObject({ code: 0, output: expect.stringContaining("Encrypted again: 1.") });
  });
});
