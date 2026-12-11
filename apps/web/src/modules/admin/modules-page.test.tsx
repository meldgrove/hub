import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModuleList } from "@hub/shared/api/modules";
import { ModulesContext } from "@/app/modules";
import { MODULES } from "@/modules";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ModulesPage } from "./modules-page";

afterEach(() => vi.unstubAllGlobals());

const states = (off: string[], inactive: string[] = off): ModuleList => ({
  modules: (["connections", "brief", "logbook"] as const).map((id) => ({
    id,
    enabled: !off.includes(id),
    active: !inactive.includes(id),
  })),
});

function renderPage() {
  return renderWithProviders(
    <ModulesContext.Provider value={MODULES}>
      <ModulesPage />
    </ModulesContext.Provider>,
  );
}

describe("ModulesPage", () => {
  it("lists the modules with their state, and why one is off", async () => {
    stubFetch({ body: states(["connections"], ["connections", "brief"]) });
    renderPage();
    expect(await screen.findByRole("switch", { name: "Connected accounts" })).not.toBeChecked();
    // The brief is on, but needs the connected accounts.
    expect(screen.getByRole("switch", { name: "Morning brief" })).toBeChecked();
    expect(screen.getByText("Off while Connected accounts is off.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Logbook" })).toBeChecked();
  });

  it("asks before it turns a module off", async () => {
    const fetch = stubFetch({ body: states([]) }, { body: states(["logbook"]) });
    renderPage();
    await userEvent.click(await screen.findByRole("switch", { name: "Logbook" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Logbook?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Logbook" })).not.toBeChecked());
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toContain("/api/v1/modules/logbook");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ enabled: false });
  });

  it("turns a module on right away", async () => {
    const fetch = stubFetch({ body: states(["logbook"]) }, { body: states([]) });
    renderPage();
    await userEvent.click(await screen.findByRole("switch", { name: "Logbook" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Logbook" })).toBeChecked());
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({ enabled: true });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
