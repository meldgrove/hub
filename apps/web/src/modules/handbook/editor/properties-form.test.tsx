import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SpaceSchema } from "@hub/shared/handbook/page";
import { valuesOf, withValues } from "./file";
import { PropertiesForm } from "./properties-form";

const schema: SpaceSchema = {
  properties: [
    { key: "team", label: "Team", type: "select", options: ["it", "hr"], required: false, help: "" },
    { key: "systems", label: "Systems", type: "list", options: [], required: false, help: "" },
  ],
  pageTypes: [],
};

/** The form wired to a file, as the editor does it. */
function Harness(props: {
  initial: string;
  onFile: (file: string) => void;
  errors?: Record<string, string>;
  drafts?: boolean;
  schema?: SpaceSchema;
}) {
  const [file, setFile] = useState(props.initial);
  const read = valuesOf(file);
  return (
    <PropertiesForm
      values={"values" in read ? read.values : {}}
      schema={props.schema ?? schema}
      errors={props.errors}
      drafts={props.drafts}
      onChange={(values) => {
        const next = withValues(file, values, props.schema ?? schema);
        setFile(next);
        props.onFile(next);
      }}
    />
  );
}

describe("PropertiesForm", () => {
  it("writes typed values into the frontmatter and keeps the body", async () => {
    const files: string[] = [];
    render(<Harness initial={"---\ntitle: VPN\n---\n\nBody\n"} onFile={(file) => files.push(file)} />);
    const title = screen.getByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "VPN access");
    await userEvent.type(screen.getByLabelText("Tags"), "Network, remote");
    await userEvent.type(screen.getByLabelText("Systems"), "Firewall{enter}Laptop");
    expect(files.at(-1)).toBe(
      "---\ntitle: VPN access\ntags:\n  - Network\n  - remote\nsystems:\n  - Firewall\n  - Laptop\n---\n\nBody\n",
    );
    // What the person typed stays as typed, including the separator.
    expect(screen.getByLabelText("Tags")).toHaveValue("Network, remote");
  });

  it("writes No for a required yes/no property that is switched off", async () => {
    const files: string[] = [];
    const remote: SpaceSchema = {
      properties: [
        { key: "remote", label: "Remote", type: "boolean", options: [], required: true, help: "" },
      ],
      pageTypes: [],
    };
    render(
      <Harness
        initial={"---\ntitle: VPN\nremote: true\n---\n"}
        schema={remote}
        onFile={(file) => files.push(file)}
      />,
    );
    await userEvent.click(screen.getByLabelText("Remote"));
    expect(files.at(-1)).toBe("---\ntitle: VPN\nremote: false\n---\n");
  });

  it("shows errors and offers to remove properties the space does not define", async () => {
    const files: string[] = [];
    render(
      <Harness
        initial={"---\ntitle: VPN\ncolor: red\n---\n"}
        errors={{ title: "Add a title" }}
        onFile={(file) => files.push(file)}
      />,
    );
    expect(screen.getByText("Add a title")).toBeInTheDocument();
    expect(screen.getByText("color: red")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove color" }));
    expect(files.at(-1)).toBe("---\ntitle: VPN\n---\n");
  });

  it("offers the draft status only to people who see the space's drafts", async () => {
    const statuses = async () => {
      await userEvent.click(screen.getByLabelText("Status"));
      return (await screen.findAllByRole("option")).map((option) => option.textContent);
    };
    const editor = render(<Harness initial={"---\ntitle: VPN\n---\n"} onFile={() => {}} />);
    expect(await statuses()).toEqual(["Draft (only editors see it)", "Active", "Deprecated"]);
    editor.unmount();

    render(<Harness initial={"---\ntitle: VPN\n---\n"} drafts={false} onFile={() => {}} />);
    expect(await statuses()).toEqual(["Active", "Deprecated"]);
  });
});
