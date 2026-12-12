import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { CrmTasks, DueCrmTasks } from "./crm-follow-ups";

afterEach(() => vi.unstubAllGlobals());
const binding = "a".repeat(64);
const origin = "https://crm.example.org";
const connected = { body: { items: [], crm: { binding, origin, followUps: true, connected: true } } };
const item = {
  entityType: "organization",
  entityId: "a",
  revision: "r",
  label: "Garden",
  action: "Send proposal",
  dueDate: "2026-04-07",
};
const data = { today: "2026-04-08", canWrite: true, items: [item] };
it("reschedules and completes the displayed revision from My tasks", async () => {
  const fetch = stubFetch(
    connected,
    { body: data },
    { status: 204 },
    { body: { ...data, items: [{ ...item, revision: "new", dueDate: "2026-05-01" }] } },
    { status: 204 },
    { body: { ...data, items: [] } },
  );
  renderWithProviders(<CrmTasks />);
  expect(await screen.findByRole("link", { name: /Send proposal/ })).toHaveAttribute(
    "href",
    origin + "/organizations/a",
  );
  await userEvent.click(screen.getByText("Reschedule"));
  fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-05-01" } });
  await userEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  const change = { entityType: "organization", entityId: "a", revision: "r", dueDate: "2026-05-01" };
  expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body))).toEqual({ binding, change });
  await userEvent.click(await screen.findByText("Done"));
  expect(await screen.findByText("No open CRM follow-ups.")).toBeVisible();
  expect(JSON.parse(String(fetch.mock.calls[4]![1]?.body))).toEqual({
    binding,
    change: { ...change, revision: "new", dueDate: null },
  });
});
it("only shows due items on Overview and respects read-only CRM access", async () => {
  stubFetch(connected, {
    body: {
      ...data,
      canWrite: false,
      items: [item, { ...item, revision: "later", action: "Visit", dueDate: "2026-05-01" }],
    },
  });
  renderWithProviders(<DueCrmTasks />);
  expect(await screen.findByText(/Send proposal/)).toBeVisible();
  expect(screen.queryByText("Visit")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
