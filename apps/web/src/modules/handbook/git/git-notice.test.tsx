import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GitSource } from "@hub/shared/api/handbook/git";
import { UIProvider, type Locale } from "@/i18n";
import { SyncStatus } from "./git-notice";

const failed = (overrides: Partial<GitSource> = {}): GitSource => ({
  repository: "example-org/it-docs",
  url: "https://github.com/example-org/it-docs",
  directory: "docs",
  include: [],
  exclude: [],
  commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
  syncRequestedAt: null,
  checkedAt: "2026-12-11T09:00:00.000Z",
  syncedAt: "2026-12-10T09:00:00.000Z",
  error: "The GitHub App has no access to example-org/it-docs",
  errorCode: "github_no_access",
  errorDetails: { repository: "example-org/it-docs" },
  skipped: [],
  ...overrides,
});

function show(source: GitSource, locale: Locale) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <UIProvider locale={locale}>
        <SyncStatus source={source} />
      </UIProvider>
    </QueryClientProvider>,
  );
}

describe("SyncStatus", () => {
  it("says why the last sync failed in the person's language", () => {
    show(failed(), "de");
    expect(
      screen.getByText(
        "Der letzte Abgleich ist fehlgeschlagen: Die GitHub-App hat keinen Zugriff auf example-org/it-docs",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has no access/)).not.toBeInTheDocument();
  });

  it("names what the code names: the repository at the time, GitHub's status", () => {
    show(
      failed({
        repository: "example-org/handbook",
        errorDetails: { repository: "example-org/it-docs" },
      }),
      "en",
    );
    expect(
      screen.getByText("The last sync failed: The GitHub App has no access to example-org/it-docs"),
    ).toBeInTheDocument();

    show(
      failed({
        error: "GitHub answered with an error (502)",
        errorCode: "github_error",
        errorDetails: { status: 502 },
      }),
      "de",
    );
    expect(
      screen.getByText(
        "Der letzte Abgleich ist fehlgeschlagen: GitHub hat mit einem Fehler geantwortet (502)",
      ),
    ).toBeInTheDocument();
  });

  it("says only that the sync failed for codes it has no words for", () => {
    show(
      failed({ error: "The sync failed; the Hub tries again", errorCode: "conflict", errorDetails: {} }),
      "de",
    );
    expect(
      screen.getByText(
        "Der letzte Abgleich ist fehlgeschlagen: Der Hub versucht es mit dem nächsten Push oder innerhalb eines Tages noch einmal",
      ),
    ).toBeInTheDocument();
  });
});
