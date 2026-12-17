import OpenAI from "openai";
import { AI_DEFAULT_BASE_URLS } from "@hub/shared/api/brief";
import {
  AiError,
  MAX_RETRIES,
  REQUEST_OPTIONS,
  REQUEST_TIMEOUT_MS,
  type AiClient,
  type AiConnection,
  type ChatResult,
  type JsonRequest,
} from "./types";

/**
 * OpenAI, Mistral AI and every other OpenAI-compatible API, through OpenAI's
 * chat completions. Structured output asks for a JSON schema first and falls
 * back to plain JSON mode, then to the prompt alone, for APIs that lack it.
 * (From Meldgrove Crew.)
 */
type FormatLevel = "json_schema" | "json_object" | "none";

/**
 * The text of a reply. OpenAI sends a string; Mistral's reasoning models
 * (e.g. mistral-large-4, Magistral) send a list of chunks: "thinking" chunks
 * with the reasoning, then "text" chunks with the answer. Only the answer
 * counts.
 */
export function replyText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((chunk: unknown) =>
      typeof chunk === "object" &&
      chunk !== null &&
      (chunk as { type?: unknown }).type === "text" &&
      typeof (chunk as { text?: unknown }).text === "string"
        ? (chunk as { text: string }).text
        : "",
    )
    .join("");
}

export function mapOpenAiError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError)
    return new AiError("authentication", "The API key was rejected");
  if (error instanceof OpenAI.NotFoundError) return new AiError("not_found", "The model was not found");
  if (error instanceof OpenAI.RateLimitError)
    return new AiError("rate_limited", "The provider's rate limit was reached");
  if (error instanceof OpenAI.APIConnectionTimeoutError)
    return new AiError("timeout", "The provider did not answer in time");
  // Provider errors may quote prompts or credentials. Keep only the status.
  if (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.UnprocessableEntityError)
    return new AiError("bad_request", `The provider rejected the request (HTTP ${error.status})`);
  if (error instanceof OpenAI.APIConnectionError)
    return new AiError("unavailable", "Could not reach the provider");
  if (error instanceof OpenAI.APIError)
    return new AiError("unavailable", `The provider returned an error (${error.status ?? "no status"})`);
  return new AiError("unavailable", "The model call failed");
}

function isFormatRejection(error: unknown): boolean {
  return (
    (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.UnprocessableEntityError) &&
    /response_format|json_schema|json_object|schema|structured/i.test(error.message)
  );
}

function messages(request: JsonRequest): OpenAI.ChatCompletionMessageParam[] {
  const list: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: request.system },
    { role: "user", content: request.prompt },
  ];
  if (request.correction) {
    list.push(
      { role: "assistant", content: request.correction.reply },
      { role: "user", content: request.correction.problem },
    );
  }
  return list;
}

export function openAiClient(connection: AiConnection, send?: typeof fetch): AiClient {
  const baseURL = connection.baseUrl ?? AI_DEFAULT_BASE_URLS[connection.kind];
  if (!baseURL) throw new AiError("not_configured", "The provider has no base URL");
  const client = new OpenAI({
    // Self-hosted APIs often take no key; the SDK insists on a value.
    apiKey: connection.apiKey ?? "none",
    baseURL,
    // SDK logs may contain the model prompt or provider response.
    logLevel: "off",
    fetch: send,
    fetchOptions: REQUEST_OPTIONS,
    maxRetries: MAX_RETRIES,
    timeout: REQUEST_TIMEOUT_MS,
  });
  // OpenAI's reasoning models take max_completion_tokens; others keep max_tokens.
  const limit = connection.kind === "openai" ? { max_completion_tokens: 16_000 } : { max_tokens: 4_096 };

  async function create(request: JsonRequest, level: FormatLevel): Promise<ChatResult> {
    const format: OpenAI.ChatCompletionCreateParamsNonStreaming["response_format"] =
      level === "json_schema"
        ? {
            type: "json_schema",
            json_schema: { name: request.schemaName, schema: request.jsonSchema, strict: true },
          }
        : level === "json_object"
          ? { type: "json_object" }
          : undefined;
    const completion = await client.chat.completions.create({
      model: request.model,
      messages: messages(request),
      ...limit,
      ...(format ? { response_format: format } : {}),
    });
    const choice = completion.choices[0];
    return {
      text: replyText(choice?.message.content),
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
      refused: Boolean(choice?.message.refusal) || choice?.finish_reason === "content_filter",
    };
  }

  return {
    async chatJson(request) {
      const levels: FormatLevel[] = ["json_schema", "json_object", "none"];
      for (const [index, level] of levels.entries()) {
        try {
          return await create(request, level);
        } catch (error) {
          if (index < levels.length - 1 && isFormatRejection(error)) continue;
          throw mapOpenAiError(error);
        }
      }
      throw new AiError("unavailable", "The model call failed");
    },
  };
}
