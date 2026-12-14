import { describe, expect, it } from "vitest";
import { proposesDraft } from "./model";

describe("whether a proposed file makes its page a draft", () => {
  const cases: [string, string | null, boolean][] = [
    ["a draft", "---\ntitle: Plan\nstatus: draft\n---\n\nText.\n", true],
    ["an active page (no status)", "---\ntitle: Plan\n---\n\nText.\n", false],
    ["a deprecated page", "---\ntitle: Plan\nstatus: deprecated\n---\n", false],
    ["a deletion", null, false],
    ["the words in the text only", "---\ntitle: Plan\n---\n\nstatus: draft\n", false],
    ["the words inside a longer value", "---\ntitle: Plan\ndescription: |\n  status: draft\n---\n", false],
    [
      "a conflict block in the frontmatter with a draft on one side",
      "---\ntitle: Plan\n<<<<<<< yours\nstatus: draft\n=======\n>>>>>>> current\n---\n\nText.\n",
      true,
    ],
    [
      "a conflict block in the frontmatter without a draft",
      "---\n<<<<<<< yours\ntitle: Plan\n=======\ntitle: The plan\n>>>>>>> current\n---\n\nText.\n",
      false,
    ],
    [
      "a conflict block in the text of a draft",
      "---\ntitle: Plan\nstatus: draft\n---\n\n<<<<<<< yours\nA\n",
      true,
    ],
  ];
  it.each(cases)("%s", (_name, markdown, expected) => {
    expect(proposesDraft(markdown)).toBe(expected);
  });
});
