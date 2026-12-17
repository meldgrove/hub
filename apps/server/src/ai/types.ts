import type { AiProviderKind } from "@hub/shared/api/brief";

/** The model this installation uses (Administration → AI model). */
export type AiConnection = {
  kind: AiProviderKind;
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
};

export type JsonRequest = {
  model: string;
  system: string;
  /** The user's turn. */
  prompt: string;
  /** Name and JSON schema of the expected object (all properties required, no extra properties). */
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  /** A previous reply and why it could not be used, for one correction round. */
  correction?: { reply: string; problem: string };
};

export type ChatResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** The model declined (safety). */
  refused: boolean;
};

/** One provider API. Implementations never log keys or message texts. */
export interface AiClient {
  chatJson(request: JsonRequest): Promise<ChatResult>;
}

/** Why a model call failed, in words an admin can act on. Never contains secrets or texts. */
export class AiError extends Error {
  constructor(
    readonly code:
      | "not_configured"
      | "authentication"
      | "rate_limited"
      | "unavailable"
      | "bad_request"
      | "not_found"
      | "refused"
      | "invalid_output"
      | "timeout",
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** Timeout of one model request, and how often the SDK retries it. */
export const REQUEST_TIMEOUT_MS = 90_000;
export const MAX_RETRIES = 1;

/**
 * How the provider clients send requests: without following redirects, which
 * would take the prompt and, in Anthropic's `x-api-key` header, the API key
 * to a host no admin entered. A redirect is the provider's error then.
 */
export const REQUEST_OPTIONS = { redirect: "manual" } as const;
