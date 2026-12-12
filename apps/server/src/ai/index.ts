import { z } from "zod";
import { aiProviderKindSchema, type AiSettings, type AiSettingsUpdate } from "@hub/shared/api/brief";
import { decryptSecret, encryptSecret, secretHint } from "../core/crypto";
import { eq } from "drizzle-orm";
import { getSetting, putSetting } from "../core/settings";
import type { DbOrTx } from "../db/client";
import { settings } from "../db/schema";
import { anthropicClient } from "./anthropic";
import { openAiClient } from "./openai";
import { AiError, type AiClient, type AiConnection, type ChatResult, type JsonRequest } from "./types";

export * from "./types";

const SETTING = "ai";

const storedSchema = z.object({
  kind: aiProviderKindSchema,
  baseUrl: z.string().nullable(),
  model: z.string(),
  /** Encrypted. */
  apiKey: z.string().nullable(),
  updatedAt: z.string(),
});

/** The installation's model with its key, or null when none is set up. */
export async function aiConnection(db: DbOrTx): Promise<AiConnection | null> {
  const stored = storedSchema.safeParse(await getSetting(db, SETTING));
  if (!stored.success) return null;
  const { kind, baseUrl, model, apiKey } = stored.data;
  return { kind, baseUrl, model, apiKey: apiKey ? decryptSecret(apiKey) : null };
}

/** Whether the installation has a model (without reading the key). */
export async function aiConfigured(db: DbOrTx): Promise<boolean> {
  return storedSchema.safeParse(await getSetting(db, SETTING)).success;
}

/** What admins see of the model: never the key. */
export async function aiSettings(db: DbOrTx): Promise<AiSettings> {
  const stored = storedSchema.safeParse(await getSetting(db, SETTING));
  if (!stored.success) {
    return { configured: false, kind: null, baseUrl: null, model: null, apiKeyHint: null, updatedAt: null };
  }
  const { kind, baseUrl, model, apiKey, updatedAt } = stored.data;
  return {
    configured: true,
    kind,
    baseUrl,
    model,
    apiKeyHint: apiKey ? secretHint(decryptSecret(apiKey)) : null,
    updatedAt,
  };
}

/** Stores the model; without `apiKey`, the stored key stays (unless the provider or its address changes). */
export async function saveAiSettings(db: DbOrTx, input: AiSettingsUpdate) {
  const previous = storedSchema.safeParse(await getSetting(db, SETTING));
  // A key stays only with the provider and address it was entered for:
  // otherwise "Check" would send the stored key to any new address.
  const keepKey =
    input.apiKey === undefined &&
    previous.success &&
    previous.data.kind === input.kind &&
    (previous.data.baseUrl ?? null) === (input.baseUrl ?? null);
  const apiKey = input.apiKey ? encryptSecret(input.apiKey) : keepKey ? previous.data.apiKey : null;
  await putSetting(db, SETTING, {
    kind: input.kind,
    baseUrl: input.baseUrl ?? null,
    model: input.model,
    apiKey,
    updatedAt: new Date().toISOString(),
  });
}

export async function removeAiSettings(db: DbOrTx) {
  await db.delete(settings).where(eq(settings.key, SETTING));
}

let testFactory: ((connection: AiConnection) => AiClient) | null = null;

/** Check permission on each send, including SDK retries and format fallbacks. */
export function aiClient(connection: AiConnection, beforeSend?: () => Promise<void>): AiClient {
  if (testFactory) {
    const client = testFactory(connection);
    return {
      async chatJson(request) {
        await beforeSend?.();
        return client.chatJson(request);
      },
    };
  }
  const send: typeof fetch | undefined =
    beforeSend &&
    (async (...args) => {
      await beforeSend();
      return fetch(...args);
    });
  return connection.kind === "anthropic" ? anthropicClient(connection, send) : openAiClient(connection, send);
}

/** Tests only: replace the provider clients; null restores the real ones. */
export function setAiClientFactoryForTests(next: ((connection: AiConnection) => AiClient) | null) {
  testFactory = next;
}

/** Takes the JSON object out of a model reply (also inside ``` fences or surrounding text). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error("No JSON object in the reply");
  }
}

export type JsonResult<T> = { value: T; inputTokens: number; outputTokens: number };

/**
 * Asks for a JSON object and validates it with `schema`. A reply that does
 * not parse or validate gets one correction round; then it fails.
 */
export async function generateJson<T>(
  client: AiClient,
  request: Omit<JsonRequest, "correction">,
  schema: z.ZodType<T>,
): Promise<JsonResult<T>> {
  let correction: JsonRequest["correction"];
  let inputTokens = 0;
  let outputTokens = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result: ChatResult = await client.chatJson({ ...request, correction });
    inputTokens += result.inputTokens;
    outputTokens += result.outputTokens;
    if (result.refused) throw new AiError("refused", "The model declined to answer");
    let problem: string;
    try {
      const parsed = schema.safeParse(extractJson(result.text));
      if (parsed.success) return { value: parsed.data, inputTokens, outputTokens };
      problem = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    } catch {
      problem = "the reply was not a JSON object";
    }
    correction = {
      reply: result.text.slice(0, 4000) || "(empty)",
      problem: `Your reply could not be used (${problem}). Reply with only a JSON object that matches this schema:\n${JSON.stringify(request.jsonSchema)}`,
    };
  }
  throw new AiError("invalid_output", "The model did not return a usable answer");
}
