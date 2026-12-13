import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { and, eq, inArray, sql } from "drizzle-orm";
import { spaceCreateSchema } from "@hub/shared/api/handbook/spaces";
import { currentStaff } from "../../directory/access";
import { config } from "../../config";
import type { Command } from "../../core/modules";
import { getDb, type Db } from "../../db/client";
import { teams, users } from "../../db/schema";
import { badRequest, forbidden, validationError } from "../../http/errors";
import type { Principal } from "./principal";
import { createSpace } from "./spaces/service";
import {
  IMPORT_CLIENT,
  describeImport,
  importNotionExport,
  plannedUrl,
  readExportZip,
} from "./notion/import";

/*
 * The Handbook's commands for operators (docs/handbook.md, "Moving pages in
 * from Notion"). They act as the person named with --as, who needs the
 * same rights as in the web app: an admin creates spaces, and the importer
 * must be able to suggest changes in the space.
 */

/** The person a command acts as: someone with access to the Hub. */
export async function commandPrincipal(db: Db, email: string, clientName: string | null): Promise<Principal> {
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(users)
    .where(and(currentStaff(), sql`lower(${users.email}) = ${email.trim().toLowerCase()}`));
  if (!user?.role) throw badRequest(`Nobody with access to the Hub has the email address ${email}`);
  return {
    kind: "user",
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: user.role === "admin" || user.role === "superadmin",
    channel: "cli",
    agent: false,
    clientName,
  };
}

function options<T extends Record<string, { type: "string" | "boolean" }>>(args: string[], spec: T) {
  try {
    return parseArgs({ args, options: spec, allowPositionals: true, strict: true });
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : "Check the arguments");
  }
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

async function readInput(file: string): Promise<Uint8Array> {
  if (file !== "-")
    return readFile(file).catch(() => {
      throw badRequest(`Cannot read ${file}`);
    });
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const importNotion: Command = {
  name: "import-notion",
  usage: "<export.zip | -> --space <space> --as <email> [--title <title>] [--dry-run]",
  summary:
    "Imports a Notion export (Markdown & CSV, with subpages) as one change set for the space's editors to review; - reads the zip from stdin. --dry-run only lists what it would do.",
  async run(args, print) {
    const { values, positionals } = options(args, {
      space: { type: "string" },
      as: { type: "string" },
      title: { type: "string" },
      "dry-run": { type: "boolean" },
    });
    const [file] = positionals;
    if (!file || !values.space || !values.as) throw badRequest(`Usage: handbook ${this.name} ${this.usage}`);
    const db = getDb();
    const principal = await commandPrincipal(db, values.as, IMPORT_CLIENT);
    const entries = readExportZip(await readInput(file));
    const source = file === "-" ? "zip" : file.split("/").pop()!;
    const result = await importNotionExport(db, principal, {
      space: values.space,
      entries,
      source,
      title: values.title,
      dryRun: values["dry-run"],
    });
    if (result.number === null) {
      print(`Would propose ${result.conversion.pages.length} pages:`);
      for (const page of result.conversion.pages) {
        print(`  ${plannedUrl(values.space, page.path)}  ←  ${page.source}`);
      }
      print("");
      print(describeImport(result, source));
      return;
    }
    print(`Change set ${result.number}: ${result.conversion.pages.length} pages, ${result.uploads} uploads.`);
    print(result.url!);
    const left = result.conversion.skipped.length + result.notUploaded.length;
    if (left > 0) print(`${left} files left out; the change set's description lists them.`);
  },
};

const createSpaceCommand: Command = {
  name: "create-space",
  usage:
    "--as <admin email> --slug <slug> --name <name> [--description <text>] [--template <key>] [--teams <team,…>] [--owners <email,…>]",
  summary:
    "Creates a space as an admin does in Administration → Handbook spaces: for everyone, or for the teams named.",
  async run(args, print) {
    const { values } = options(args, {
      as: { type: "string" },
      slug: { type: "string" },
      name: { type: "string" },
      description: { type: "string" },
      template: { type: "string" },
      teams: { type: "string" },
      owners: { type: "string" },
    });
    if (!values.as) throw badRequest(`Usage: handbook ${this.name} ${this.usage}`);
    const db = getDb();
    const principal = await commandPrincipal(db, values.as, null);
    if (!principal.isAdmin) throw forbidden("Only admins create spaces");
    const teamNames = list(values.teams);
    const ownerEmails = list(values.owners).map((email) => email.toLowerCase());
    const teamRows = teamNames.length
      ? await db
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(and(inArray(teams.name, teamNames), eq(teams.isActive, true)))
      : [];
    const missingTeams = teamNames.filter((name) => teamRows.filter((row) => row.name === name).length !== 1);
    if (missingTeams.length > 0) throw badRequest(`No single team has the name ${missingTeams.join(", ")}`);
    const ownerRows = ownerEmails.length
      ? await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(inArray(sql`lower(${users.email})`, ownerEmails))
      : [];
    const missingOwners = ownerEmails.filter(
      (email) => !ownerRows.some((row) => row.email.toLowerCase() === email),
    );
    if (missingOwners.length > 0)
      throw badRequest(`Nobody has the email address ${missingOwners.join(", ")}`);
    const parsed = spaceCreateSchema.safeParse({
      slug: values.slug,
      name: values.name,
      description: values.description,
      template: values.template,
      access: teamRows.length > 0 ? "teams" : "everyone",
      teamIds: teamRows.map((row) => row.id),
      ownerIds: ownerRows.map((row) => row.id),
    });
    if (!parsed.success) {
      const fields = Object.fromEntries(
        parsed.error.issues.map((issue) => [issue.path.join("."), issue.message]),
      );
      throw validationError(fields, Object.values(fields)[0] ?? "Check the arguments");
    }
    const space = await createSpace(db, principal, parsed.data);
    print(
      `Created the space ${space.name}: ${new URL(`/handbook/${space.slug}`, config().APP_URL).toString()}`,
    );
  },
};

export const handbookCommands: Command[] = [createSpaceCommand, importNotion];
