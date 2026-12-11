import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GitSource } from "@hub/shared/api/handbook/git";
import { UIProvider, type Locale } from "@/i18n";
import { Skipped, SyncStatus } from "./git-notice";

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

describe("Skipped", () => {
  it("says why each file could not become a page in the person's language", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <UIProvider locale="de">
          <Skipped
            source={failed({
              skipped: [
                {
                  file: "docs/wifi.md",
                  reason: "Another file has the same page path: docs/Wifi.markdown",
                  code: "path_taken",
                  details: { file: "docs/Wifi.markdown" },
                },
                {
                  file: "docs/big.md",
                  reason: "Larger than 500000 characters",
                  code: "too_large",
                  details: { limit: 500000 },
                },
                {
                  file: "docs/setup.md",
                  reason: "The frontmatter is not valid YAML",
                  code: "frontmatter_invalid",
                },
                // The Handbook's own words name the line to change.
                {
                  file: "docs/notes.md",
                  reason:
                    "Line 3: this paragraph has more than 5000 characters; split it up with blank lines",
                  code: "text_refused",
                },
                // Stored before codes: as it was stored.
                { file: "docs/old.md", reason: "Not UTF-8 text" },
              ],
            })}
          />
        </UIProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText("5 Dateien konnten keine Seiten werden")).toBeInTheDocument();
    expect([...container.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "docs/wifi.md: Eine andere Datei hat denselben Seitenpfad: docs/Wifi.markdown",
      "docs/big.md: Länger als 500.000 Zeichen",
      "docs/setup.md: Die Frontmatter ist kein gültiges YAML",
      "docs/notes.md: Das Handbuch nimmt den Text nicht an: Line 3: this paragraph has more than 5000 characters; split it up with blank lines",
      "docs/old.md: Not UTF-8 text",
    ]);
  });
});
