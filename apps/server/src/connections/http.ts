import type { Provider } from "@hub/shared/api/connections";

/** The provider no longer accepts the person's token: they connect again. */
export class ProviderAccessError extends Error {
  override name = "ProviderAccessError";
  constructor(readonly provider: Provider) {
    super(`${provider} rejected the access`);
  }
}

/** The person did not grant a permission this needs. */
export class ProviderPermissionError extends Error {
  override name = "ProviderPermissionError";
  constructor(readonly provider: Provider) {
    super(`${provider} refused a permission`);
  }
}

/** The provider did not answer, or answered with an error. Never carries response bodies. */
export class ProviderError extends Error {
  override name = "ProviderError";
  constructor(
    readonly provider: Provider,
    readonly status: number | null,
    options?: { cause?: unknown },
  ) {
    super(status ? `${provider} answered ${status}` : `${provider} did not answer`, options);
  }
}

const TIMEOUT_MS = 10_000;

/** A request to a provider, with a timeout; a network failure becomes a `ProviderError`. */
export async function providerFetch(
  provider: Provider,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new ProviderError(provider, null, { cause: error });
  }
}

/**
 * The JSON of a successful answer. 401 means the token is no longer valid,
 * 403 a missing permission; other errors become a `ProviderError`.
 */
export async function providerJson<T>(provider: Provider, response: Response): Promise<T> {
  if (response.status === 401) {
    await response.body?.cancel();
    throw new ProviderAccessError(provider);
  }
  if (response.status === 403) {
    await response.body?.cancel();
    throw new ProviderPermissionError(provider);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError(provider, response.status);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new ProviderError(provider, response.status, { cause: error });
  }
}

/** The error code of an OAuth token endpoint's error answer (`invalid_grant`, …). */
export async function oauthErrorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

/** Tokens from a provider's token endpoint. */
export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
};
