import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { ThemeProvider } from "@/lib/theme";
import { UIProvider } from "@/i18n";
import { Appearance } from "./appearance";

afterEach(() => {
  localStorage.removeItem("hub.theme");
  document.documentElement.classList.remove("dark");
  document.documentElement.style.removeProperty("color-scheme");
});

it("pulls the cord by keyboard and touch, keeping the regular theme options in sync", async () => {
  const user = userEvent.setup();
  render(
    <UIProvider locale="en">
      <ThemeProvider>
        <Appearance />
      </ThemeProvider>
    </UIProvider>,
  );
  const cord = screen.getByRole("button", { name: "Pull the cord for moonlight" });
  cord.focus();
  await user.keyboard("{Enter}");
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(localStorage.getItem("hub.theme")).toBe("dark");
  await user.click(screen.getByRole("button", { name: "Pull the cord for daylight" }));
  expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Device setting" }));
  expect(localStorage.getItem("hub.theme")).toBe("system");
});
