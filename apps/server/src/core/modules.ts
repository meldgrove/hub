import type { Hono } from "hono";
import { sql } from "drizzle-orm";
import {
  MODULE_REQUIRES,
  MODULES,
  moduleIdSchema,
  type ModuleId,
  type ModuleState,
} from "@hub/shared/api/modules";
import type { DbOrTx } from "../db/client";
import type { AppEnv } from "../http/env";
import type { AgendaSource } from "../agenda/source";
import type { KnowledgeSource } from "../knowledge/source";
import type { ModuleTools } from "../agents/mcp/tools";
import type { SecretColumn } from "./rotate-secrets";
import { getSetting, putSetting } from "./settings";

/** A job the worker repeats every `minutes`, first after `firstDelayMs`. */
export type Job = {
  task: string;
  /** The Sentry cron monitor. */
  monitor: string;
  minutes: number;
  firstDelayMs: number;
  /** `signal` aborts when the worker stops; long jobs end early then. */
  run: (signal: AbortSignal) => Promise<unknown>;
};

/**
 * A command for operators, run in the server's container
 * (`node apps/server/dist/cli.mjs <module> <name> …`, docs/architecture.md,
 * Commands). It acts as the person it names, with the same rules as the
 * web app.
 */
export type Command = {
  name: string;
  /** The arguments, for the help: `<file> --space <space>`. */
  usage: string;
  summary: string;
  /** `print` writes a line of the command's output. Errors end the command. */
  run: (args: string[], print: (line: string) => void) => Promise<void>;
};

type Parts = {
  /** Routes under /api/v1. Each module owns the first path segments of its routes. */
  api?: Hono<AppEnv>;
  /**
   * Routes for other apps under /api/v1/hooks/<module id>: server to
   * server, without a session or the same-origin check, so each route
   * checks its caller itself (a signature or a token). 404 while the module
   * is off.
   */
  hooks?: Hono<AppEnv>;
  /** Scheduled jobs. A module that is off skips its runs. */
  jobs?: Job[];
  /**
   * Documents for the shared index (search, `docs/architecture.md`). Its
   * source name is the module's ID; while the module is off, its documents
   * are left out of search.
   */
  knowledge?: KnowledgeSource;
  /**
   * What the module asks of people, each with its day, for their agenda
   * (the overview's "Needs you today", the morning brief). Left out while
   * the module is off.
   */
  agenda?: AgendaSource[];
  /** Tools for AI apps (MCP), offered while the module is active. */
  mcp?: ModuleTools;
  /** Commands for operators; refused while the module is off. */
  commands?: Command[];
  /** Columns with values of `encryptSecret`, for `rotate-secrets`; also while the module is off. */
  secrets?: SecretColumn[];
};

/**
 * A part of the Hub (`docs/architecture.md`, Modules). Core modules are
 * always on; admins can turn off the others (`MODULES`).
 */
export type ServerModule = Parts & ({ id: ModuleId; core?: false } | { id: string; core: true });

const KEY = "modules";

/** The modules an admin turned off. Unknown ids (a module that was removed) are ignored. */
async function turnedOff(db: DbOrTx): Promise<Set<ModuleId>> {
  const value = await getSetting(db, KEY);
  const off = Array.isArray(value?.off) ? value.off : [];
  return new Set(off.flatMap((id) => (moduleIdSchema.safeParse(id).success ? [id as ModuleId] : [])));
}

function statesFrom(off: Set<ModuleId>): ModuleState[] {
  const active = (id: ModuleId): boolean =>
    !off.has(id) && (MODULE_REQUIRES[id] ?? []).every((needed) => active(needed));
  return MODULES.map((id) => ({ id, enabled: !off.has(id), active: active(id) }));
}

/** Every module that can be turned off, with the admin's choice and whether it is active. */
export async function moduleStates(db: DbOrTx): Promise<ModuleState[]> {
  return statesFrom(await turnedOff(db));
}

/** The active modules: enabled, with every module they need active too. */
export async function activeModules(db: DbOrTx): Promise<Set<ModuleId>> {
  const states = await moduleStates(db);
  return new Set(states.filter((state) => state.active).map((state) => state.id));
}

export async function moduleActive(db: DbOrTx, id: ModuleId): Promise<boolean> {
  return (await activeModules(db)).has(id);
}

/** Turns a module on or off. Its data stays either way. */
export async function enableModule(db: DbOrTx, id: ModuleId, enabled: boolean) {
  await db.transaction(async (tx) => {
    // Two admins at once: the second one reads the first one's choice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub:modules'))`);
    const off = await turnedOff(tx);
    if (enabled) off.delete(id);
    else off.add(id);
    await putSetting(tx, KEY, { off: MODULES.filter((module) => off.has(module)) });
  });
}
