import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { webApp } from "./static";

const code = "export const answer = 42;\n".repeat(100);
let dist: string;

beforeAll(async () => {
  dist = await mkdtemp(path.join(tmpdir(), "hub-web-"));
  await mkdir(path.join(dist, "assets"));
  await writeFile(path.join(dist, "assets/app.js"), code);
  await writeFile(path.join(dist, "assets/app.js.br"), brotliCompressSync(code));
  await writeFile(path.join(dist, "assets/app.js.gz"), gzipSync(code));
  await writeFile(path.join(dist, "assets/small.js"), "1;");
  process.env.WEB_DIST_DIR = dist;
});

afterAll(async () => {
  delete process.env.WEB_DIST_DIR;
  await rm(dist, { recursive: true });
});

const get = (file: string, encoding?: string, method = "GET") =>
  webApp().request(`/assets/${file}`, {
    method,
    headers: encoding ? { "accept-encoding": encoding } : {},
  });

it("sends the compressed copy a browser accepts, as JavaScript that stays cached", async () => {
  const response = await get("app.js", "gzip, deflate, br, zstd");
  expect(response.headers.get("content-encoding")).toBe("br");
  expect(response.headers.get("vary")).toBe("Accept-Encoding");
  expect(response.headers.get("content-type")).toMatch(/^text\/javascript/);
  expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(brotliDecompressSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(code);
  expect((await get("app.js", "gzip")).headers.get("content-encoding")).toBe("gzip");
  const head = await get("app.js", "br", "HEAD");
  expect(head.headers.get("content-encoding")).toBe("br");
  expect(await head.text()).toBe("");
});

it("sends the file itself to a client that accepts no compression, and when it has no copy", async () => {
  for (const response of [await get("app.js"), await get("app.js", "br;q=0")]) {
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(await response.text()).toBe(code);
  }
  const small = await get("small.js", "br");
  expect(small.headers.get("content-encoding")).toBeNull();
  expect(await small.text()).toBe("1;");
});
