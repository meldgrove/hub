import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BriefSettings } from "@hub/shared/api/brief";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { BriefSettingsCard, briefTimes } from "./brief-settings-card";

afterEach(() => vi.unstubAllGlobals());

const settings: BriefSettings = {
  available: true,
  needsSetup: false,
  sourceStates: {
    calendar: "ok",
    gmail: "missing_permission",
    notion: "not_connected",
    logbook: "ok",
    handbook: "unavailable",
  },
  preferences: { enabled: true, sources: null, emailPreviews: true, time: "07:30", days: [1, 2, 3, 4, 5] },
};

describe("BriefSettingsCard", () => {
  it("says when no AI model is set up", async () => {
    stubFetch({ body: { ...settings, available: false } });
    renderWithProviders(<BriefSettingsCard />);
    expect(await screen.findByText(/No AI model is set up for this Hub/)).toBeInTheDocument();
  });

  it("saves previews separately by keyboard and flags unavailable sources only while selected", async () => {
    const preferences = { ...settings.preferences, emailPreviews: false };
    const sources = ["calendar", "notion", "logbook", "handbook"];
    const fetch = stubFetch(
      { body: settings },
      { body: { ...settings, preferences } },
      { body: { ...settings, preferences: { ...preferences, sources } } },
    );
    renderWithProviders(<BriefSettingsCard />);
    const gmail = await screen.findByRole("switch", { name: "Gmail" });
    expect(gmail).toHaveAccessibleDescription(/Permission missing/);
    expect(screen.getByRole("switch", { name: "Notion" })).toHaveAccessibleDescription(
      /Account not connected/,
    );
    const previews = screen.getByRole("switch", { name: "Let AI read Gmail previews" });
    previews.focus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(previews).not.toBeChecked());
    expect(previews).toHaveFocus();
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toMatchObject({ emailPreviews: false });
    await userEvent.click(gmail);
    await waitFor(() => expect(gmail).not.toBeChecked());
    expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body)).sources).toEqual(sources);
    expect(screen.queryByText("Permission missing")).toBeNull();
    expect(screen.getByText(/AI receives no email data/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Google Calendar" })).toBeChecked();
  });

  it("saves the time and the days", async () => {
    const fetch = stubFetch(
      { body: settings },
      { body: { ...settings, preferences: { ...settings.preferences, time: "08:00" } } },
      {
        body: {
          ...settings,
          preferences: { ...settings.preferences, time: "08:00", days: [1, 2, 3, 4, 5, 6] },
        },
      },
    );
    renderWithProviders(<BriefSettingsCard />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Time" }), "08:00");
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({
      enabled: true,
      time: "08:00",
      days: [1, 2, 3, 4, 5],
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Sat" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Sat" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body)).days).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("briefTimes", () => {
  it("offers quarter hours in the morning, and a saved time outside them", () => {
    expect(briefTimes("07:30")).toHaveLength(33);
    expect(briefTimes("18:00").at(-1)).toBe("18:00");
  });
});
