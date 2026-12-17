import Anthropic from "@anthropic-ai/sdk";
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

/** Room for adaptive thinking plus the answer; only the tokens used are billed. */
const MAX_TOKENS = 16_000;

export function mapAnthropicError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
    return new AiError("authentication", "The API key was rejected");
  if (error instanceof Anthropic.NotFoundError) return new AiError("not_found", "The model was not found");
  if (error instanceof Anthropic.RateLimitError)
    return new AiError("rate_limited", "The provider's rate limit was reached");
  if (error instanceof Anthropic.APIConnectionTimeoutError)
    return new AiError("timeout", "The provider did not answer in time");
  // Provider errors may quote prompts or credentials. Keep only the status.
  if (error instanceof Anthropic.BadRequestError)
    return new AiError("bad_request", `The provider rejected the request (HTTP ${error.status})`);
  if (error instanceof Anthropic.APIConnectionError)
    return new AiError("unavailable", "Could not reach the provider");
  if (error instanceof Anthropic.APIError)
    return new AiError("unavailable", `The provider returned an error (${error.status ?? "no status"})`);
  return new AiError("unavailable", "The model call failed");
}

function messages(request: JsonRequest): Anthropic.MessageParam[] {
  const list: Anthropic.MessageParam[] = [{ role: "user", content: request.prompt }];
  if (request.correction) {
    list.push(
      { role: "assistant", content: request.correction.reply },
      { role: "user", content: request.correction.problem },
    );
  }
  return list;
}

/** Anthropic's Messages API, with structured output where the model has it. (From Meldgrove Crew.) */
export function anthropicClient(connection: AiConnection, send?: typeof fetch): AiClient {
  const client = new Anthropic({
    // Always explicit, so the SDK never picks up credentials from the environment.
    apiKey: connection.apiKey || "missing-api-key",
    ...(connection.baseUrl ? { baseURL: connection.baseUrl } : {}),
    // SDK logs may contain the model prompt or provider response.
    logLevel: "off",
    fetch: send,
    fetchOptions: REQUEST_OPTIONS,
    maxRetries: MAX_RETRIES,
    timeout: REQUEST_TIMEOUT_MS,
  });

  async function create(request: JsonRequest, structured: boolean): Promise<ChatResult> {
    const response = await client.messages.create({
      model: request.model,
      max_tokens: MAX_TOKENS,
      system: request.system,
      messages: messages(request),
      ...(structured
        ? { output_config: { format: { type: "json_schema", schema: request.jsonSchema } } }
        : {}),
    });
    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    return {
      text,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      refused: response.stop_reason === "refusal",
    };
  }

  return {
    async chatJson(request) {
      try {
        return await create(request, true);
      } catch (error) {
        // Older models have no structured outputs: ask for JSON in the prompt only.
        if (
          error instanceof Anthropic.BadRequestError &&
          /output_config|format|schema/i.test(error.message)
        ) {
          try {
            return await create(request, false);
          } catch (retryError) {
            throw mapAnthropicError(retryError);
          }
        }
        throw mapAnthropicError(error);
      }
    },
  };
}
