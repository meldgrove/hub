import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  switchNonce,
  type SwitchCommand,
  type SwitchRequest,
  type SwitchResult,
  type SwitchStatus,
} from "@hub/shared/api/switcher";
import { config } from "../../config";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getDb, type Tx } from "../../db/client";
import { forbidden } from "../../http/errors";
import { switchLinks as links, type LinkKind } from "./schema";
import { admitted } from "./admission";

const opaque = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const after = (seconds: number) => new Date(Date.now() + seconds * 1000);
const reject = () => forbidden("This app link is unavailable. Start again in Settings.");
type Peer = "crm" | "event";
const tokenSchema = z.string().regex(/^mg_switch_[A-Za-z0-9_-]{43}$/);
const tokenReply = z.strictObject({ token: tokenSchema });
const ok = z.strictObject({ ok: z.literal(true) });

// The two installations register each other in deployment configuration.
// A caller can never supply an address, a redirect URI, a role or an account.
function pair(id: Peer) {
  const { APP_URL: origin, CRM_ORIGIN, EVENT_ORIGIN } = config();
  const peer = id === "event" ? EVENT_ORIGIN : CRM_ORIGIN;
  if (CRM_ORIGIN === EVENT_ORIGIN) return null;
  if (!peer || peer === origin) return null;
  for (const value of [origin, peer]) {
    const url = URL.parse(value);
    if (!url || url.protocol !== "https:" || url.origin !== value) return null;
  }
  function kind(value: LinkKind) {
    return id === "event" ? (`event:${value}` as const) : value;
  }
  return { origin, peer, kind };
}
type Pair = NonNullable<ReturnType<typeof pair>>;
const matches = ({ origin, peer }: Pair) =>
  and(eq(links.origin, origin), eq(links.peer, peer), gt(links.expiresAt, new Date()));
const sessionLink = (pair: Pair, sessionId: string) => and(matches(pair), eq(links.sessionId, sessionId));

const protocol = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["review", "approve", "decline"]),
    state: switchNonce,
    challenge: switchNonce,
  }),
  z.strictObject({ action: z.literal("exchange"), code: switchNonce, verifier: switchNonce }),
  z.strictObject({ action: z.enum(["check", "revoke"]), token: tokenSchema }),
]);
type Step = z.infer<typeof protocol>;

async function send(pair: Pair, body: Step) {
  try {
    const response = await fetch(pair.peer + "/api/v1/hooks/switcher", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
      headers: {
        "content-type": "application/json",
        "x-meldgrove-origin": pair.origin,
        "x-meldgrove-destination": pair.peer,
      },
      body: JSON.stringify(body),
    });
    if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("application/json"))
      return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

// Keep revocation ordered with issuance, including when a remote response
// arrives late. Never hold the lock while waiting for the other app.
async function serialize<T>(sessionId: string, write: (tx: Tx) => Promise<T>) {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"app-switch:" + sessionId},0))`);
    return write(tx);
  });
}
async function put(
  pair: Pair,
  sessionId: string,
  kind: LinkKind,
  digest: string,
  proof: string | null,
  lifetime: number,
  consume?: { kind: LinkKind; digest: string },
) {
  const fields = { origin: pair.origin, peer: pair.peer, digest, proof, expiresAt: after(lifetime) };
  await serialize(sessionId, async (tx) => {
    if (consume) {
      const [pending] = await tx
        .delete(links)
        .where(
          and(
            sessionLink(pair, sessionId),
            eq(links.kind, pair.kind(consume.kind)),
            eq(links.digest, consume.digest),
          ),
        )
        .returning({ id: links.id });
      if (!pending) throw reject();
    }
    await tx
      .insert(links)
      .values({ sessionId, kind: pair.kind(kind), ...fields })
      .onConflictDoUpdate({ target: [links.sessionId, links.kind], set: fields });
  });
}
function open(value: string | null) {
  if (!value) return null;
  try {
    return decryptSecret(value);
  } catch {
    return null;
  }
}
function approval(pair: Pair, sessionId: string, { state, challenge }: SwitchRequest) {
  return createHmac("sha256", config().AUTH_SECRET)
    .update(JSON.stringify(["app-switch", pair.origin, pair.peer, sessionId, state, challenge]))
    .digest("base64url");
}

// This endpoint never accepts a staff cookie or a contact/AI credential.
// Short-lived codes are single use. Long-lived grants answer one question:
// is this exact destination session still admitted?
export async function receive(sender: string | undefined, destination: string | undefined, input: unknown) {
  const approved = pair(sender === config().EVENT_ORIGIN ? "event" : "crm");
  const parsed = protocol.safeParse(input);
  if (!approved || sender !== approved.peer || destination !== approved.origin || !parsed.success)
    throw reject();
  const step = parsed.data;
  const db = getDb();
  if ("token" in step) {
    const key = and(
      matches(approved),
      eq(links.kind, approved.kind("granted")),
      eq(links.digest, hash(step.token)),
    );
    if (step.action === "revoke") {
      await db.delete(links).where(key);
    } else {
      const [row] = await db.select({ sessionId: links.sessionId }).from(links).where(key);
      if (!row || !(await admitted(row.sessionId))) throw reject();
    }
    return { ok: true };
  }
  if (step.action === "exchange") {
    const [offer] = await db
      .select()
      .from(links)
      .where(
        and(
          matches(approved),
          eq(links.kind, approved.kind("offer")),
          eq(links.digest, hash(step.code)),
          eq(links.proof, hash(step.verifier)),
        ),
      );
    if (!offer || !(await admitted(offer.sessionId))) throw reject();
    const token = "mg_switch_" + opaque();
    await put(approved, offer.sessionId, "granted", hash(token), null, 8 * 3600, {
      kind: "offer",
      digest: offer.digest,
    });
    return { token };
  }
  // The requesting installation must still have a live matching intent.
  // Consume it upon approval, before handing out a code. A second approval
  // or an old bookmark cannot re-open a completed or revoked request.
  const request = and(
    matches(approved),
    eq(links.kind, approved.kind("request")),
    eq(links.digest, hash(step.state)),
  );
  const [row] = await db.select().from(links).where(request);
  const verifier = open(row?.proof ?? null);
  if (!row || !verifier || hash(verifier) !== step.challenge || !(await admitted(row.sessionId)))
    throw reject();
  if (step.action === "decline") await db.delete(links).where(request);
  if (step.action === "approve") {
    const [bound] = await db
      .update(links)
      .set({ digest: hash("bound:" + step.state), expiresAt: after(90) })
      .where(request)
      .returning({ id: links.id });
    if (!bound) throw reject();
  }
  return { ok: true };
}

export async function status(sessionId: string, peerId: Peer = "crm"): Promise<SwitchStatus> {
  const approved = pair(peerId);
  const result: SwitchStatus = { configured: false, connected: false, sharing: false, target: null };
  if (!approved || !(await admitted(sessionId))) return result;
  result.configured = true;
  const rows = await getDb().select().from(links).where(sessionLink(approved, sessionId));
  result.sharing = rows.some((row) => row.kind === approved.kind("granted"));
  const connection = rows.find((row) => row.kind === approved.kind("connected"));
  if (!connection) return result;
  result.connected = true;
  const token = open(connection.proof);
  if (!token || !ok.safeParse(await send(approved, { action: "check", token })).success) return result;
  // A session can end or a user can disconnect during the network call.
  const [current] = await getDb()
    .select({ digest: links.digest })
    .from(links)
    .where(and(sessionLink(approved, sessionId), eq(links.kind, approved.kind("connected"))));
  if (current?.digest === connection.digest && (await admitted(sessionId)))
    result.target = {
      id: peerId,
      label: peerId === "event" ? "Meldgrove Event" : "Meldgrove CRM",
      href: approved.peer,
    };
  return result;
}

export async function command(
  sessionId: string,
  step: SwitchCommand,
  peerId: Peer = "crm",
): Promise<SwitchResult> {
  const db = getDb();
  const approved = pair(peerId);
  if (step.action === "disconnect") {
    if (!approved) return {};
    // Local revocation takes effect first, even if the peer is offline.
    const rows = await serialize(sessionId, async (tx) =>
      tx
        .delete(links)
        .where(and(eq(links.sessionId, sessionId), eq(links.peer, approved.peer)))
        .returning(),
    );
    const row = rows.find((row) => row.kind === approved.kind("connected"));
    const token = open(row?.proof ?? null);
    if (row?.peer === approved.peer && row.origin === approved.origin && token)
      await send(approved, { action: "revoke", token });
    return {};
  }
  if (!approved || !(await admitted(sessionId))) throw reject();
  const { peer } = approved;
  if (step.action === "start") {
    const state = opaque(),
      verifier = opaque();
    await put(approved, sessionId, "request", hash(state), encryptSecret(verifier), 600);
    return {
      redirect: peer + "/settings/switch?" + new URLSearchParams({ state, challenge: hash(verifier) }),
    };
  }
  if (step.action === "finish") {
    const [request] = await db
      .select()
      .from(links)
      .where(
        and(
          sessionLink(approved, sessionId),
          eq(links.kind, approved.kind("request")),
          eq(links.digest, hash("bound:" + step.state)),
        ),
      );
    const verifier = open(request?.proof ?? null);
    if (!request || !verifier) throw reject();
    const reply = tokenReply.safeParse(
      await send(approved, { action: "exchange", code: step.code, verifier }),
    );
    if (!reply.success || !(await admitted(sessionId))) throw reject();
    await put(
      approved,
      sessionId,
      "connected",
      hash(reply.data.token),
      encryptSecret(reply.data.token),
      8 * 3600,
      { kind: "request", digest: request.digest },
    );
    return {};
  }
  const { state, challenge } = step;
  const signature = approval(approved, sessionId, step);
  if (step.action === "review") {
    if (!ok.safeParse(await send(approved, { action: "review", state, challenge })).success) throw reject();
    await put(approved, sessionId, "review", hash(signature), null, 600);
    return { origin: peer, approval: signature };
  }
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(step.approval))) throw reject();
  const review = and(
    sessionLink(approved, sessionId),
    eq(links.kind, approved.kind("review")),
    eq(links.digest, hash(signature)),
  );
  const [pending] = await db.select({ id: links.id }).from(links).where(review);
  if (!pending) throw reject();
  if (!step.allow) await db.delete(links).where(review);
  const confirmed = await send(approved, { action: step.allow ? "approve" : "decline", state, challenge });
  if (!ok.safeParse(confirmed).success) throw reject();
  if (!step.allow) return { redirect: peer + (peerId === "event" ? "/?hub" : "/settings?tab=security") };
  if (!(await admitted(sessionId))) throw reject();
  const code = opaque();
  await put(approved, sessionId, "offer", hash(code), challenge, 90, {
    kind: "review",
    digest: hash(signature),
  });
  // Only a one-time S256-bound code in the browser fragment. It never
  // reaches an HTTP request log, and the menu contains only a bare origin.
  return { redirect: peer + "/settings/switch#" + new URLSearchParams({ code, state }) };
}
