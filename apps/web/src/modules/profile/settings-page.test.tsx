import { Suspense } from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@hub/shared/api/users";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { timeZones } from "@/lib/time-zones";
import { SettingsPage } from "./settings-page";

const member: Me = {
  id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [{ id: "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d", name: "Programs" }],
  modules: [],
};

// The cards of the modules (connected accounts, the brief) have their own tests.

afterEach(() => vi.unstubAllGlobals());

function renderPage() {
  return renderWithProviders(
    <Suspense fallback={null}>
      <SettingsPage />
    </Suspense>,
  );
}

describe("SettingsPage", () => {
  it("shows the account with role and teams", async () => {
    stubFetch({ body: member });
    renderPage();

    expect(await screen.findByText("kim@example.org")).toBeInTheDocument();
    expect(screen.getByText("Member")).toBeInTheDocument();
    expect(screen.getByText("Programs")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit name and passkeys" })).not.toBeInTheDocument();
  });

  it("opens native account settings at the issuer", async () => {
    const nativeAccountUrl = "https://login.example.org/account";
    stubFetch({ body: { ...member, nativeAccountUrl } });
    renderPage();
    expect(await screen.findByRole("link", { name: "Edit name and passkeys" })).toHaveAttribute(
      "href",
      nativeAccountUrl,
    );
    expect(screen.getByText(/next time you sign in/)).toBeInTheDocument();
  });

  it("saves the language", async () => {
    const fetch = stubFetch({ body: member }, { body: { ...member, locale: "de" } });
    renderPage();

    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Language" }), "Deutsch");

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe("/api/v1/me");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ locale: "de" });
  });

  it("saves the time zone", async () => {
    const fetch = stubFetch({ body: member }, { body: { ...member, timeZone: "America/New_York" } });
    renderPage();

    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Time zone" }),
      "America/New York",
    );

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({ timeZone: "America/New_York" });
  });
});

describe("timeZones", () => {
  it("lists the browser's time zones with UTC and the person's own", () => {
    const zones = timeZones("Mars/Olympus_Mons");
    expect(zones).toContain("Europe/Berlin");
    expect(zones).toContain("UTC");
    expect(zones).toContain("Mars/Olympus_Mons");
  });
});
