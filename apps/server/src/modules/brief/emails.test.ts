import { describe, expect, it } from "vitest";
import { verdictsFromReply } from "./emails";

describe("verdictsFromReply", () => {
  const ids = new Map([
    ["e1", "message-1"],
    ["e2", "message-2"],
    ["e3", "message-3"],
  ]);

  it("maps short IDs to Gmail messages and keeps reasons plain, without links", () => {
    const verdicts = verdictsFromReply(
      {
        emails: [
          {
            id: " e1 ",
            important: true,
            reason: "Asks for **your** approval, see [here](https://evil.example.org)",
          },
          { id: "e1", important: false, reason: null },
          { id: "e2", important: false, reason: "Only a newsletter" },
          { id: "e9", important: true, reason: "Not in the data" },
        ],
      },
      ids,
    );
    expect([...verdicts]).toEqual([
      ["message-1", { important: true, reason: "Asks for your approval, see here" }],
      ["message-2", { important: false, reason: null }],
      // Left out by the model: not important.
      ["message-3", { important: false, reason: null }],
    ]);
  });

  it("keeps an important email without a reason", () => {
    const verdicts = verdictsFromReply(
      { emails: [{ id: "e1", important: true, reason: "https://x.example.org" }] },
      ids,
    );
    expect(verdicts.get("message-1")).toEqual({ important: true, reason: null });
  });
});
