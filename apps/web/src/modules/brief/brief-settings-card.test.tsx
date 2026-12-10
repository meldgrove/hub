import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BriefSettings } from "@hub/shared/api/brief";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { BriefSettingsCard, briefTimes } from "./brief-settings-card";

afterEach(() => vi.unstubAllGlobals());

const settings: BriefSettings = {
  available: true,
  preferences: { enabled: true, time: "07:30", days: [1, 2, 3, 4, 5] },
};

describe("BriefSettingsCard", () => {
  it("says when no AI model is set up", async () => {
    stubFetch({ body: { ...settings, available: false } });
    renderWithProviders(<BriefSettingsCard />);
    expect(await screen.findByText(/No AI model is set up for this Hub/)).toBeInTheDocument();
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
