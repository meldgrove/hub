import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { SwitchPage } from "./switch-page";

const account = vi.hoisted(() => ({ id: "staff", role: "superadmin" }));
vi.mock("@/hooks/use-me", () => ({ useMe: () => account }));
afterEach(() => {
  account.role = "superadmin";
  vi.unstubAllGlobals();
});

it("keeps app addresses and connection controls out of an ordinary admin's page", () => {
  account.role = "admin";
  const fetch = stubFetch();
  const view = renderWithProviders(<SwitchPage />);
  expect(view.container).toBeEmptyDOMElement();
  expect(fetch).not.toHaveBeenCalled();
});

it("connects and removes only the chosen app and never puts a code in the URL", async () => {
  const user = userEvent.setup();
  const settings = (connected: boolean) => ({
    body: {
      peers: [
        { id: "event", origin: "https://event.example.org", connected: false },
        { id: "crm", origin: "https://crm.example.org", connected },
      ],
    },
  });
  const fetch = stubFetch(
    settings(false),
    { body: { ok: true } },
    settings(true),
    { body: { ok: true } },
    settings(false),
  );
  renderWithProviders(<SwitchPage />);
  const field = await screen.findByLabelText("CRM · Connection code");
  const code = "c".repeat(43);
  await user.type(field, code);
  await user.keyboard("{Enter}");
  const remove = await screen.findByRole("button", { name: "Disconnect" });
  expect(fetch.mock.calls[1]?.[0]).toBe("/api/v1/switcher");
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({ action: "connect", app: "crm", code });
  expect(screen.getByLabelText("Event · Connection code")).toHaveValue("");
  await user.click(remove);
  expect(await screen.findByLabelText("CRM · Connection code")).toHaveValue("");
  expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({ action: "disconnect", app: "crm" });
});
