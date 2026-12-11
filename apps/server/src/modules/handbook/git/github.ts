import { createPrivateKey, type KeyObject } from "node:crypto";
import { SignJWT } from "jose";
import type { GitSyncErrorCode } from "@hub/shared/api/handbook/git";
import { config, type GitHubConfig } from "../../../config";
import { encodePath, type TreeEntry } from "./import";

/*
 * GitHub's API for spaces from GitHub, as the Hub's GitHub App
 * (docs/handbook.md, "Spaces from GitHub"). The app signs a short JWT with
 * its private key, finds its installation on a repository and gets an
 * installation token for that one repository with read access to its
 * contents; the token is kept in memory until five minutes before it ends.
 * Tokens, keys and file contents are never logged; errors carry plain
 * messages and a code.
 */

const TIMEOUT_MS = 20_000;
/** A token is used until this long before it ends. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** A failed call, with a message for the space's owners and a code for logs. */
export class GitHubError extends Error {
  override name = "GitHubError";
  constructor(
    readonly code: Exclude<GitSyncErrorCode, "sync_failed" | "git_page_missing">,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type App = GitHubConfig & { key: KeyObject };

let keyCache: { pem: string; key: KeyObject } | undefined;
const tokens = new Map<string, { token: string; expiresAt: number }>();

/** Tests only: forget the tokens (and key) kept in memory. */
export function resetGitHubForTests() {
  tokens.clear();
  keyCache = undefined;
}

function app(): App {
  const github = config().github;
  if (!github) throw new GitHubError("github_not_set_up", "The GitHub App is not set up");
  if (keyCache?.pem !== github.privateKey) {
    try {
      keyCache = { pem: github.privateKey, key: createPrivateKey(github.privateKey) };
    } catch {
      throw new GitHubError("github_key_invalid", "The GitHub App's private key cannot be read");
    }
  }
  return { ...github, key: keyCache.key };
}

/** The app's own token: a JWT signed with its key, valid for nine minutes (GitHub allows ten). */
async function appJwt(github: App): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  try {
    return await new SignJWT({})
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt(now - 60)
      .setExpirationTime(now + 9 * 60)
      .setIssuer(github.appId)
      .sign(github.key);
  } catch {
    throw new GitHubError("github_key_invalid", "The GitHub App's private key cannot be read");
  }
}

type Response<T> = { status: number; data: T | null };

const JSON_TYPE = "application/vnd.github+json";

/** A request to GitHub's API; a failed connection or a rate limit throws. */
async function send(
  github: App,
  path: string,
  options: { token: string; method?: string; body?: unknown; accept?: string },
): Promise<globalThis.Response> {
  let response: globalThis.Response;
  try {
    response = await fetch(`${github.apiUrl}${path}`, {
      method: options.method ?? "GET",
      headers: {
        accept: options.accept ?? JSON_TYPE,
        "x-github-api-version": "2022-11-28",
        "user-agent": "meldgrove-hub",
        authorization: `Bearer ${options.token}`,
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new GitHubError("github_timeout", "GitHub did not answer in time");
    }
    throw new GitHubError("github_unreachable", "GitHub could not be reached");
  }
  const rateLimited =
    response.status === 429 ||
    (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
  if (rateLimited) {
    await response.body?.cancel().catch(() => undefined);
    throw new GitHubError(
      "github_rate_limited",
      "GitHub's rate limit is reached; the Hub tries again later",
      response.status,
    );
  }
  return response;
}

async function call<T>(
  github: App,
  path: string,
  options: { token: string; method?: string; body?: unknown },
): Promise<Response<T>> {
  const response = await send(github, path, options);
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { status: response.status, data: null };
  }
  try {
    return { status: response.status, data: (await response.json()) as T };
  } catch {
    throw new GitHubError("github_invalid_response", "GitHub sent an answer the Hub cannot read");
  }
}

function failed(status: number): GitHubError {
  if (status === 401) {
    return new GitHubError(
      "github_unauthorized",
      "GitHub did not accept the GitHub App's ID or private key",
      status,
    );
  }
  return new GitHubError("github_error", `GitHub answered with an error (${status})`, status);
}

const noAccess = (repository: string, status?: number) =>
  new GitHubError("github_no_access", `The GitHub App has no access to ${repository}`, status);

const tokenKey = (github: App, repository: string) =>
  `${github.apiUrl}|${github.appId}|${repository.toLowerCase()}`;

/** An installation token for one repository, read-only on its contents; kept until shortly before it ends. */
async function repositoryToken(github: App, repository: string): Promise<string> {
  const cacheKey = tokenKey(github, repository);
  const cached = tokens.get(cacheKey);
  if (cached && cached.expiresAt - TOKEN_MARGIN_MS > Date.now()) return cached.token;
  tokens.delete(cacheKey);
  const jwt = await appJwt(github);
  const installation = await call<{ id: number }>(github, `/repos/${repository}/installation`, {
    token: jwt,
  });
  if (installation.status === 404) throw noAccess(repository, 404);
  if (!installation.data) throw failed(installation.status);
  const name = repository.split("/")[1]!;
  const issued = await call<{ token: string; expires_at: string }>(
    github,
    `/app/installations/${installation.data.id}/access_tokens`,
    { token: jwt, method: "POST", body: { repositories: [name], permissions: { contents: "read" } } },
  );
  if (issued.status === 403 || issued.status === 404 || issued.status === 422) {
    throw noAccess(repository, issued.status);
  }
  if (!issued.data?.token) throw failed(issued.status);
  const expiresAt = Date.parse(issued.data.expires_at);
  tokens.set(cacheKey, {
    token: issued.data.token,
    expiresAt: Number.isNaN(expiresAt) ? Date.now() + 60 * 60_000 : expiresAt,
  });
  return issued.data.token;
}

/** A call with the repository's token; a token GitHub no longer accepts is replaced once. */
async function repositoryCall<T>(github: App, repository: string, path: string): Promise<Response<T>> {
  const result = await call<T>(github, path, { token: await repositoryToken(github, repository) });
  if (result.status !== 401) return result;
  tokens.delete(tokenKey(github, repository));
  return call<T>(github, path, { token: await repositoryToken(github, repository) });
}

/** The head of the repository's default branch. */
export type Head = { branch: string; commit: string; tree: string };

/** A file's bytes as GitHub sends them, and their number when GitHub says it. */
export type RepositoryFile = { body: ReadableStream<Uint8Array>; size: number | null };

/** Reads repositories as the Hub's GitHub App (`GITHUB_APP_*`). */
export type GitHubClient = {
  /** Where people open the repositories, e.g. https://github.com. */
  webUrl: string;
  head(repository: string): Promise<Head>;
  /** Every file and folder at a tree, recursively. */
  tree(repository: string, tree: string): Promise<TreeEntry[]>;
  /** A file's text; null when it is not UTF-8 text. */
  blob(repository: string, sha: string): Promise<string | null>;
  /** A file at a commit, as it is (an image); null when the commit has no such file. */
  file(repository: string, path: string, commit: string): Promise<RepositoryFile | null>;
};

/** The client; "not set up" when the GitHub App's variables are missing. */
export function githubClient(): GitHubClient {
  const github = app();
  return {
    webUrl: github.webUrl,

    async head(repository) {
      const repo = await repositoryCall<{ default_branch?: string }>(
        github,
        repository,
        `/repos/${repository}`,
      );
      if (repo.status === 404 || repo.status === 403) throw noAccess(repository, repo.status);
      const branch = repo.data?.default_branch;
      if (!branch) throw failed(repo.status);
      const head = await repositoryCall<{ commit?: { sha?: string; commit?: { tree?: { sha?: string } } } }>(
        github,
        repository,
        `/repos/${repository}/branches/${encodeURIComponent(branch)}`,
      );
      if (head.status === 404) {
        throw new GitHubError(
          "github_no_branch",
          `The repository ${repository} has no commits on its default branch yet`,
          404,
        );
      }
      const commit = head.data?.commit?.sha;
      const tree = head.data?.commit?.commit?.tree?.sha;
      if (!commit || !tree) throw failed(head.status);
      return { branch, commit, tree };
    },

    async tree(repository, tree) {
      const result = await repositoryCall<{ tree?: TreeEntry[]; truncated?: boolean }>(
        github,
        repository,
        `/repos/${repository}/git/trees/${tree}?recursive=1`,
      );
      if (!result.data?.tree) throw failed(result.status);
      if (result.data.truncated) {
        throw new GitHubError(
          "github_tree_truncated",
          "The repository has too many files: GitHub sent only part of them. Choose a directory with fewer files.",
        );
      }
      return result.data.tree;
    },

    async blob(repository, sha) {
      const result = await repositoryCall<{ content?: string; encoding?: string }>(
        github,
        repository,
        `/repos/${repository}/git/blobs/${sha}`,
      );
      if (result.data?.content === undefined) throw failed(result.status);
      const bytes =
        result.data.encoding === "base64"
          ? Buffer.from(result.data.content, "base64")
          : Buffer.from(result.data.content, "utf8");
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return null;
      }
    },

    async file(repository, path, commit) {
      const url = `/repos/${repository}/contents/${encodePath(path)}?ref=${encodeURIComponent(commit)}`;
      const read = async () =>
        send(github, url, {
          token: await repositoryToken(github, repository),
          accept: "application/vnd.github.raw+json",
        });
      let response = await read();
      if (response.status === 401) {
        await response.body?.cancel().catch(() => undefined);
        tokens.delete(tokenKey(github, repository));
        response = await read();
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 404) return null;
        throw failed(response.status);
      }
      const length = response.headers.get("content-length");
      return { body: response.body, size: length && /^\d+$/.test(length) ? Number(length) : null };
    },
  };
}
