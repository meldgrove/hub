import { createBrowserHistory } from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authClient, finishSignOut } from "@/lib/auth-client";
import { openApp, startServer } from "@/test-app";

vi.mock("@/lib/auth-client", () => ({
  authClient: { signOut: vi.fn(() => Promise.resolve({ data: null })) },
  finishSignOut: vi.fn(),
}));

const options = { teams: [], tags: [], people: [], ownerTeamIds: [], today: "2026-12-15" };
const routes = { "GET /logbook/options": () => ({ body: options }) };

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A form with typed text: the Logbook's new entry. */
async function typeInForm() {
  const field = await screen.findByLabelText<HTMLInputElement>(/^Title/);
  fireEvent.change(field, { target: { value: "Typed for an hour" } });
  return field;
}

it("asks before the tab closes while text is unsaved", async () => {
  startServer(routes);
  window.history.replaceState(null, "", "/logbook/new");
  const history = createBrowserHistory();
  openApp("/logbook/new", history);
  const close = () => {
    const event = new Event("beforeunload", { cancelable: true });
    act(() => void window.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const field = await screen.findByLabelText(/^Title/);
  expect(close()).toBe(false);
  await typeInForm();
  expect(close()).toBe(true);
  // Nothing left to lose.
  fireEvent.change(field, { target: { value: "" } });
  expect(close()).toBe(false);
  history.destroy();
});

it("asks before the person signs out", async () => {
  startServer(routes);
  openApp("/logbook/new");
  const field = await typeInForm();
  const signOut = async () => {
    await userEvent.click(screen.getByRole("button", { name: /Kim Example/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    return screen.findByRole("alertdialog", { name: "Leave without saving?" });
  };
  await userEvent.click(within(await signOut()).getByRole("button", { name: "Cancel" }));
  expect(authClient.signOut).not.toHaveBeenCalled();
  expect(field).toHaveValue("Typed for an hour");
  await userEvent.click(within(await signOut()).getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(finishSignOut).toHaveBeenCalled());
  expect(authClient.signOut).toHaveBeenCalledTimes(1);
});
