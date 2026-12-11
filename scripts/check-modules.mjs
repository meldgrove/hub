#!/usr/bin/env node
// Keeps the Hub a modular monolith (docs/architecture.md, Modules):
// - a module uses another module only through that module's index.ts,
// - code outside modules/ does not use modules, except the composition
//   points that read the list of modules (modules/index.ts).
// Tests are exempt: they may set up data through any module.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const APPS = [
  { src: "apps/server/src", alias: null, composition: ["http/app.ts", "worker/index.ts", "cli.ts"] },
  { src: "apps/web/src", alias: "@/", composition: ["router.tsx"] },
];

const isTest = (path) => /\.test\.tsx?$/.test(path) || path.startsWith("test/") || /^test-/.test(path);

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function resolveFile(base) {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** "core", "registry", or the module's name, for a path relative to src/. */
function areaOf(path) {
  if (path === "modules/index.ts") return { kind: "registry" };
  const folder = path.match(/^modules\/([^/]+)\/(.+)$/);
  if (folder) return { kind: "module", name: folder[1], entry: /^index\.tsx?$/.test(folder[2]) };
  const single = path.match(/^modules\/([^/]+)\.tsx?$/);
  if (single) return { kind: "module", name: single[1], entry: true };
  return { kind: "core" };
}

const IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;

const problems = [];
for (const app of APPS) {
  const src = join(root, app.src);
  for (const file of files(src)) {
    const path = relative(src, file);
    if (isTest(path)) continue;
    const from = areaOf(path);
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const spec = match[1] ?? match[2];
      let base;
      if (spec.startsWith(".")) base = resolve(dirname(file), spec);
      else if (app.alias && spec.startsWith(app.alias)) base = join(src, spec.slice(app.alias.length));
      else continue;
      const target = resolveFile(base);
      if (!target) continue;
      const to = areaOf(relative(src, target));
      const where = `${app.src}/${path} imports ${relative(root, target)}`;
      if (to.kind === "registry") {
        if (!app.composition.includes(path)) {
          problems.push(`${where}: only ${app.composition.join(", ")} read the list of modules`);
        }
      } else if (to.kind === "module") {
        if (from.kind === "core" && !app.composition.includes(path)) {
          problems.push(`${where}: code outside modules/ must not use a module`);
        } else if (from.kind === "module" && from.name !== to.name && !to.entry) {
          problems.push(`${where}: use the ${to.name} module through its index.ts`);
        }
      }
    }
  }
}

if (problems.length > 0) {
  process.stderr.write(
    `Module boundaries (docs/architecture.md, Modules):\n${problems.map((p) => `  ${p}\n`).join("")}`,
  );
  process.exit(1);
}
