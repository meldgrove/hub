import { storedSecrets } from "./core/crypto";
import { moduleActive, type Command, type ServerModule } from "./core/modules";
import { describeRotation, rotateSecrets, type SecretColumn } from "./core/rotate-secrets";
import { closeDb, getDb, getPool } from "./db/client";
import { AppError } from "./http/errors";
import { logger } from "./logger";
import { MODULES } from "./modules";

/*
 * Commands for operators, run in the server's container with the server's
 * settings (docs/architecture.md, Commands):
 *
 *   node apps/server/dist/cli.mjs <module> <command> [arguments]
 *
 * Modules offer them (`ServerModule.commands`); without arguments, the
 * list. A module that is off refuses its commands. `rotate-secrets` belongs
 * to no module: it covers all of them, also those that are off.
 */

/** The core's columns with stored credentials; modules name theirs (`ServerModule.secrets`). */
const CORE_SECRETS: SecretColumn[] = [
  { table: "settings", column: "value", fields: ["apiKey"] },
  { table: "sessions", column: "native_logout_hint", expires: true },
];

const print = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);

function help(modules: ServerModule[]) {
  print("Usage: node apps/server/dist/cli.mjs <module> <command> [arguments]");
  print("");
  print("  rotate-secrets");
  print("      Encrypts stored credentials again with the first key in ENCRYPTION_KEY");
  for (const module of modules) {
    for (const command of module.commands ?? []) {
      print("");
      print(`  ${module.id} ${command.name} ${command.usage}`);
      print(`      ${command.summary}`);
    }
  }
}

export async function runCli(args: string[], modules: ServerModule[] = MODULES): Promise<number> {
  const [moduleId, name, ...rest] = args;
  if (moduleId === "rotate-secrets" && !name) {
    const columns = [...CORE_SECRETS, ...modules.flatMap((module) => module.secrets ?? [])];
    const { lines, done } = describeRotation(await rotateSecrets(getPool(), columns, storedSecrets));
    lines.forEach(done ? print : fail);
    return done ? 0 : 1;
  }
  const module = modules.find((candidate) => candidate.id === moduleId);
  const command: Command | undefined = module?.commands?.find((candidate) => candidate.name === name);
  if (!module || !command) {
    if (moduleId && moduleId !== "--help")
      fail(`No such command: ${[moduleId, name].filter(Boolean).join(" ")}`);
    help(modules);
    return moduleId && moduleId !== "--help" ? 2 : 0;
  }
  if (!module.core && !(await moduleActive(getDb(), module.id))) {
    fail(`The module ${module.id} is off (Administration → Modules).`);
    return 1;
  }
  try {
    await command.run(rest, print);
    return 0;
  } catch (error) {
    if (error instanceof AppError) {
      const fields = Object.entries(error.fields ?? {}).filter(([, message]) => message !== error.message);
      fail([error.message, ...fields.map(([key, message]) => `  ${key}: ${message}`)].join("\n"));
      return 1;
    }
    throw error;
  }
}

async function main() {
  // Commands answer on stdout; the logs keep to warnings unless LOG_LEVEL says otherwise.
  if (!process.env.LOG_LEVEL) logger.level = "warn";
  try {
    process.exitCode = await runCli(process.argv.slice(2));
  } catch (error) {
    logger.error({ err: error }, "command failed");
    fail(error instanceof Error ? error.message : "The command failed");
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

if (process.argv[1] && /cli\.(?:mjs|ts)$/.test(process.argv[1])) await main();
