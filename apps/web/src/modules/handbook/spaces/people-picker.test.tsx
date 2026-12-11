import { useState } from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PeopleList } from "@hub/shared/api/users";
import { renderWithProviders } from "@/test-utils";
import { PeoplePicker } from "./people-picker";

const person = (id: string, name: string) => ({
  id: `7d9f3c56-63c4-4a3e-9d1b-00000000000${id}`,
  name,
  email: `${name.split(" ")[0]!.toLowerCase()}@example.org`,
  image: null,
  teams: [],
});
const kim = person("1", "Kim Example");
const rita = person("2", "Rita Reader");
const sam = person("3", "Sam Sample");

/** Answers the Hub's people list: everyone whose name contains `q`. */
function stubPeople() {
  const mock = vi.fn(async (url: string) => {
    const q = new URL(url, "http://localhost").searchParams.get("q")?.toLowerCase() ?? "";
    const body: PeopleList = {
      items: [kim, rita, sam].filter((one) => one.name.toLowerCase().includes(q)),
      teams: [],
    };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function Picker(props: { multiple?: boolean; exclude?: string[]; onChange: (value: string[]) => void }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <PeoplePicker
      id="people"
      multiple={props.multiple}
      exclude={props.exclude}
      value={value}
      onChange={(next) => {
        setValue(next);
        props.onChange(next);
      }}
    />
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("PeoplePicker", () => {
  it("searches the Hub's people and chooses one by id", async () => {
    const fetch = stubPeople();
    const onChange = vi.fn();
    renderWithProviders(<Picker exclude={[sam.id]} onChange={onChange} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    // People already chosen elsewhere (e.g. members) are not offered.
    expect(await screen.findByRole("option", { name: /Kim Example/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Sam Sample/ })).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Name or email"), "rit");
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /Kim Example/ })).not.toBeInTheDocument(),
    );
    expect(fetch.mock.calls.at(-1)![0]).toBe("/api/v1/people?q=rit");
    await user.click(screen.getByRole("option", { name: /Rita Reader/ }));
    expect(onChange).toHaveBeenLastCalledWith([rita.id]);
    expect(screen.getByRole("combobox")).toHaveTextContent("Rita Reader");
  });

  it("chooses several people and removes them again", async () => {
    stubPeople();
    const onChange = vi.fn();
    renderWithProviders(<Picker multiple onChange={onChange} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Kim Example/ }));
    await user.click(screen.getByRole("option", { name: /Sam Sample/ }));
    await user.keyboard("{Escape}");
    expect(onChange).toHaveBeenLastCalledWith([kim.id, sam.id]);
    await user.click(screen.getByRole("button", { name: "Remove: Kim Example" }));
    expect(onChange).toHaveBeenLastCalledWith([sam.id]);
  });

  it("keeps the names of chosen people when a later search no longer lists them", async () => {
    stubPeople();
    renderWithProviders(<Picker multiple onChange={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Kim Example/ }));
    await user.type(screen.getByPlaceholderText("Name or email"), "sam");
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /Kim Example/ })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("option", { name: /Sam Sample/ }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Remove: Kim Example" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove: Sam Sample" })).toBeInTheDocument();
  });
});
