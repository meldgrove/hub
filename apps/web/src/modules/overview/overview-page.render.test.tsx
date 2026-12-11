import { Suspense } from "react";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@hub/shared/api/users";
import { ModulesContext, type WebModule } from "@/app/modules";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { OverviewPage } from "./overview-page";

afterEach(() => vi.unstubAllGlobals());

const me = (modules: Me["modules"]): Me => ({
  id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [],
  modules,
});

const card = (text: string) => () => <p>{text}</p>;
const labels = { en: "Test", de: "Test" };
const modules: WebModule[] = [
  {
    id: "brief",
    name: labels,
    description: labels,
    overview: [{ id: "brief", place: "top", Component: card("The brief") }],
  },
  {
    id: "logbook",
    name: labels,
    description: labels,
    overview: [{ id: "decisions", place: "grid", Component: card("The decisions") }],
  },
];

function renderPage(active: Me["modules"]) {
  stubFetch({ body: me(active) });
  return renderWithProviders(
    <ModulesContext.Provider value={modules}>
      <Suspense fallback={null}>
        <OverviewPage />
      </Suspense>
    </ModulesContext.Provider>,
  );
}

describe("OverviewPage", () => {
  it("shows the cards of the active modules only", async () => {
    renderPage(["logbook"]);
    expect(await screen.findByText("The decisions")).toBeInTheDocument();
    expect(screen.queryByText("The brief")).not.toBeInTheDocument();
  });

  it("says so when every module with cards is off", async () => {
    renderPage([]);
    expect(await screen.findByText("Nothing here yet")).toBeInTheDocument();
  });
});
