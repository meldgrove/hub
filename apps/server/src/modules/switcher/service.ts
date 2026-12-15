import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  names,
  peerId,
  peers,
  type PairStatus,
  type Peer,
  type SwitchCommand,
} from "@hub/shared/api/switcher";
import { config } from "../../config";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getPool } from "../../db/client";
import { showHubShortcut, switchAccess } from "../../switch-access";
import { normalizeGroup } from "../../directory/groups";
import { createKeycloakClient } from "../../directory/keycloak";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const identity = z.strictObject({ issuer: z.string().min(1).max(1024), subject: z.string().min(1).max(512) });
type Identity = z.infer<typeof identity>;
const incoming = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("confirm"),
    app: peerId,
    identity,
    code: token,
    until: z.number().int(),
    proof: token,
  }),
  z.strictObject({ action: z.literal("list"), app: peerId, token, identity }),
  z.strictObject({ action: z.literal("disconnect"), app: peerId, token }),
]);
const https = (value: string) => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && url.origin === value;
};
function installations() {
  const { APP_URL, CRM_ORIGIN, EVENT_ORIGIN, IAM_ORIGIN, HELPDESK_ORIGIN, BACKUP_ORIGIN } = config();
  const origins = {
    crm: CRM_ORIGIN,
    event: EVENT_ORIGIN,
    iam: IAM_ORIGIN,
    helpdesk: HELPDESK_ORIGIN,
    backup: BACKUP_ORIGIN,
  };
  return peers.flatMap((id) => {
    const origin = origins[id];
    if (
      !origin ||
      !https(origin) ||
      !https(APP_URL) ||
      APP_URL === origin ||
      peers.some((other) => other !== id && origins[other] === origin)
    )
      return [];
    return [{ id, origin }];
  });
}
type Installation = ReturnType<typeof installations>[number];
// A v2 peer rejects the whole menu on an unknown ID. Keep the original
// wire spelling and confirmation context while apps upgrade independently.
const wireId = (id: Peer | "hub") => (id === "backup" ? "backups" : id);
// The peer calls the pinned Hub to confirm its superadmin initiated this
// exact exchange. This works across replicas and never trusts origin headers alone.
function confirmation(peer: Installation, person: Identity, code: string, until: number) {
  return createHmac("sha256", config().AUTH_SECRET)
    .update(
      JSON.stringify([
        "app-switch-confirm",
        config().APP_URL,
        wireId(peer.id),
        peer.origin,
        person.issuer,
        person.subject,
        code,
        until,
      ]),
    )
    .digest("base64url");
}
async function credential({ id, origin }: Installation) {
  const { rows } = await getPool().query<{ id: string; proof: string }>(
    "SELECT id, proof FROM switcher_pairs WHERE id IN ($1,$5) AND origin=$2 AND peer=$3 AND issuer=$4",
    [id, config().APP_URL, origin, config().OIDC_ISSUER, wireId(id)],
  );
  try {
    const row = rows[0];
    if (rows.length !== 1 || !row?.proof) return null;
    return { ...row, token: token.parse(decryptSecret(row.proof)) };
  } catch {
    return null;
  }
}
async function send(peer: Installation, body: object): Promise<unknown> {
  try {
    const response = await fetch(peer.origin + "/api/v1/hooks/switcher", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout("code" in body ? 8000 : 2500),
      headers: {
        "content-type": "application/json",
        "x-meldgrove-origin": config().APP_URL,
        "x-meldgrove-destination": peer.origin,
      },
      body: JSON.stringify(body),
    });
    if (response.ok && response.headers.get("content-type")?.startsWith("application/json"))
      return await response.json();
  } catch {
    /* Hide this destination without affecting the other links. */
  }
  return null;
}
export async function status(): Promise<PairStatus[]> {
  return Promise.all(
    installations().map(async (peer) => ({ ...peer, connected: !!(await credential(peer)) })),
  );
}
const link = (id: Peer | "hub", origin: string) => ({ id, name: names[id], origin });
const approved = z.strictObject({ ok: z.literal(true) });
const directoryCheck = z.strictObject({ keycloakGroupHashes: z.array(token).min(1) });

// Read enabled membership once for this person's menu, only when needed.
// Never store the result or pass it to the browser or a connected app.
async function directoryGroups(person: Identity): Promise<string[]> {
  if (config().DIRECTORY !== "keycloak" || person.issuer !== config().OIDC_ISSUER) return [];
  try {
    const signal = AbortSignal.timeout(1500);
    const client = createKeycloakClient({
      fetch: (url, init) => fetch(url, { ...init, signal, redirect: "error" }),
    });
    return await client.userGroups(person.subject, { requireEnabled: true });
  } catch {
    return [];
  }
}

function matchesDirectory(
  peer: Peer,
  required: string[],
  person: Identity,
  credential: string,
  paths: string[],
) {
  const hashes = new Set(required);
  const matches = (path: string) =>
    hashes.has(
      createHmac("sha256", credential)
        .update(JSON.stringify(["switcher-group", person.issuer, person.subject, path]))
        .digest("base64url"),
    );
  // Helpdesk accepts subgroups of a role group. Other peers require an exact path.
  if (peer !== "helpdesk") return paths.some(matches);
  return paths.some((path) => {
    let group = "/" + normalizeGroup(path);
    while (group.length > 1) {
      if (matches(group)) return true;
      group = group.slice(0, group.lastIndexOf("/"));
    }
    return false;
  });
}

async function destinations(person: Identity, source?: Peer) {
  let membership: Promise<string[]> | undefined;
  const groups = () => (membership ??= directoryGroups(person));
  const links = await Promise.all(
    installations().map(async (peer) => {
      if (peer.id === source) return [];
      const saved = await credential(peer);
      if (!saved) return [];
      const answer = await send(peer, { action: "check", token: saved.token, identity: person });
      if (!approved.safeParse(answer).success) {
        const check = directoryCheck.safeParse(answer);
        if (
          !check.success ||
          peer.id === "event" ||
          !matchesDirectory(peer.id, check.data.keycloakGroupHashes, person, saved.token, await groups())
        )
          return [];
      }
      if (saved.proof !== (await credential(peer))?.proof) return [];
      return [link(peer.id, peer.origin)];
    }),
  );
  const applications = links.flat();
  if (source && (await showHubShortcut(person, groups))) applications.unshift(link("hub", config().APP_URL));
  return applications;
}
export async function list(person: Identity | null) {
  if (!person || !(await switchAccess(person))) return [];
  const links = await destinations(person);
  return (await switchAccess(person)) ? links : [];
}
export async function change(person: Identity | null, cmd: SwitchCommand) {
  const peer = installations().find((p) => p.id === cmd.app);
  if (!peer || !person || (await switchAccess(person)) !== "superadmin") return false;
  if (cmd.action === "disconnect") {
    const saved = await credential(peer);
    if (saved) {
      await getPool().query("DELETE FROM switcher_pairs WHERE id=$1 AND proof=$2", [saved.id, saved.proof]);
      await send(peer, { action: "disconnect", token: saved.token });
    }
    return true;
  }
  const until = Date.now() + 60_000;
  const proof = confirmation(peer, person, cmd.code, until);
  const reply = z
    .strictObject({ app: peerId, token })
    .safeParse(await send(peer, { action: "connect", code: cmd.code, identity: person, until, proof }));
  if (!reply.success || reply.data.app !== peer.id || (await switchAccess(person)) !== "superadmin")
    return false;
  await getPool().query(
    `WITH previous AS (DELETE FROM switcher_pairs WHERE id='backups' AND $1='backup')
     INSERT INTO switcher_pairs(id,origin,peer,issuer,proof) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT(id) DO UPDATE SET origin=$2,peer=$3,issuer=$4,proof=$5`,
    [peer.id, config().APP_URL, peer.origin, person.issuer, encryptSecret(reply.data.token)],
  );
  return true;
}
// Only an already paired installation may ask for the menu of its signed-in user.
// The user need not have access to Hub itself to switch between two other apps.
export async function receive(sender: string | undefined, target: string | undefined, input: unknown) {
  const parsed = incoming.safeParse(input);
  if (!parsed.success || target !== config().APP_URL) return null;
  const step = parsed.data;
  const source = installations().find((p) => p.id === step.app && p.origin === sender);
  if (!source) return null;
  if (step.action === "confirm") {
    if (
      step.until <= Date.now() ||
      !timingSafeEqual(
        Buffer.from(step.proof),
        Buffer.from(confirmation(source, step.identity, step.code, step.until)),
      )
    )
      return null;
    return (await switchAccess(step.identity)) === "superadmin" ? { ok: true } : null;
  }
  const saved = await credential(source);
  if (!saved || !timingSafeEqual(Buffer.from(saved.token), Buffer.from(step.token))) return null;
  if (step.action === "disconnect") {
    await getPool().query("DELETE FROM switcher_pairs WHERE id=$1 AND proof=$2", [saved.id, saved.proof]);
    return { ok: true };
  }
  if (step.identity.issuer !== config().OIDC_ISSUER) return null;
  const applications = await destinations(step.identity, source.id);
  if (saved.proof !== (await credential(source))?.proof) return null;
  return { applications: applications.map((link) => ({ ...link, id: wireId(link.id) })) };
}
