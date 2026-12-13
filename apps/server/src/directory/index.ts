import type { DirectoryStatus } from "@hub/shared/api/directory";
import type { Role } from "@hub/shared/roles";
import { config, type Config } from "../config";
import { getDb } from "../db/client";
import { createClaimGroups } from "./claims";
import { roleMaxAgeSeconds } from "./access";
import { inGroup, roleGroups } from "./groups";
import { createKeycloakClient, type KeycloakClient } from "./keycloak";
import { admit, subjectBinding, type SignInGroups, type SignInTokens, type SubjectBinding } from "./sign-in";
import { directoryStatus, syncDirectory } from "./sync";

export type { KeycloakClient, KeycloakUser } from "./keycloak";
export type { SignInTokens } from "./sign-in";

/**
 * Where roles come from (DIRECTORY, docs/identity-and-access.md): the
 * Keycloak Admin API, the groups claim, or explicit local assignments.
 */
export type Directory = {
  readonly mode: DirectoryStatus["mode"];
  /**
   * Decides a person's role at sign-in, stores it with the
   * provider subject, and returns it; null: no access, no session. Needs the
   * ID token of this sign-in. An unavailable source never grants a session.
   */
  admit(userId: string, tokens: SignInTokens): Promise<Role | null>;
  /** Whether the person is bound to this provider subject, to another one, or to none yet. */
  subjectBinding(userId: string, subject: string): Promise<SubjectBinding>;
  /**
   * Maximum age of a successful directory check in seconds.
   */
  readonly roleMaxAgeSeconds: number;
  /** Everyone in the role groups (Keycloak); null when roles come from the sign-in. */
  readonly sync: DirectorySync | null;
  /** The mode, the role groups, the sync interval and the last sync. */
  status(): Promise<DirectoryStatus>;
};

export type DirectorySync = {
  readonly everyMinutes: number;
  /**
   * Updates everyone's role from the role groups and records the outcome for
   * `status`. Fails when Keycloak cannot be read; does nothing (0 people)
   * while another process syncs. `skipped`: people whose account belongs to
   * another Keycloak user.
   */
  run(): Promise<{ people: number; skipped: number }>;
  /** Fails with a plain message unless the service account can read every role group and the teams group. */
  check(): Promise<void>;
};

export function createDirectory(options: { keycloak?: KeycloakClient } = {}): Directory {
  const settings = config();
  const mode = settings.IAM_NATIVE ? "native" : settings.DIRECTORY;
  const status = (syncMinutes: number | null) => directoryStatus(getDb(), mode, syncMinutes);

  if (settings.DIRECTORY === "keycloak") {
    // Sync and check get a new client (and token), so fixed permissions count at once.
    const newClient = () => options.keycloak ?? createKeycloakClient();
    let signInClient: KeycloakClient | undefined;
    const groups: SignInGroups = {
      source: "directory",
      async read(_claims, subject) {
        const client = (signInClient ??= newClient());
        const paths = await client.userGroups(subject);
        const teams = settings.GROUP_TEAMS
          ? (await client.subgroups(settings.GROUP_TEAMS)).filter((team) =>
              paths.some((path) => inGroup(path, team.path)),
            )
          : [];
        return { paths, teams };
      },
    };
    const everyMinutes = settings.DIRECTORY_SYNC_MINUTES;
    return {
      mode: "keycloak",
      admit: (userId, tokens) => admit(groups, userId, tokens),
      subjectBinding,
      roleMaxAgeSeconds: roleMaxAgeSeconds(),
      sync: {
        everyMinutes,
        run: async () => syncDirectory(newClient()),
        check: async () => {
          const paths = [...Object.values(roleGroups()), config().GROUP_TEAMS].filter(
            (group): group is string => Boolean(group),
          );
          await newClient().check(paths);
        },
      },
      status: () => status(everyMinutes),
    };
  }

  const claimGroups = createClaimGroups();
  const groups: SignInGroups | null =
    settings.DIRECTORY === "local"
      ? null
      : {
          source: "sign_in",
          read: async (claims, subject, tokens) => ({
            paths: await claimGroups(claims, subject, tokens.accessToken),
          }),
        };
  return {
    mode,
    admit: (userId, tokens) => admit(groups, userId, tokens),
    subjectBinding,
    roleMaxAgeSeconds: roleMaxAgeSeconds(),
    sync: null,
    status: () => status(null),
  };
}

let current: { settings: Config; directory: Directory } | undefined;

/** The directory of the current configuration (a new one when the configuration changes, as in tests). */
export function directory(): Directory {
  const settings = config();
  if (current?.settings !== settings) current = { settings, directory: createDirectory() };
  return current.directory;
}
