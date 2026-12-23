import { renderHook, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { FormDialog, FormDialogs } from "./form-dialog";
import { problemOf } from "./form-fields";

const newVersion = "Version 2 was added after you opened the page. Reload the page and read it, then decide.";

describe("refusals of fields without a control", () => {
  it("problemOf returns the messages of hidden values", () => {
    const { result } = renderHook(() => useForm({ defaultValues: { summary: "", version: 1 } }));
    const error = new ApiError(422, "validation_error", "Check the highlighted fields", {
      version: newVersion,
    });
    expect(problemOf(result.current, error, ["version"])).toBe(newVersion);
  });

  it("a dialog shows the messages of fields it has no input for above its buttons", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError(422, "validation_error", "Check the highlighted fields", {
      deciderId: "The decider no longer has access",
    });
    render(
      <FormDialogs>
        <FormDialog
          trigger={<button type="button">Submit</button>}
          title="Submit"
          submitLabel="Send"
          done="Sent"
          initial={{}}
          onSubmit={() => Promise.reject(refusal)}
        />
      </FormDialogs>,
    );
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The decider no longer has access");
  });
});
