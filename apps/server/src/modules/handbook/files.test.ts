import { describe, expect, it } from "vitest";
import { cleanFilename, mentionedFileIds } from "./files";

describe("file mentions", () => {
  it("finds upload ids in links, absolute URLs and any case", () => {
    const id = "0b6f3a52-6f1c-4b8e-9d3a-2f6c1e7a9b10";
    const other = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    expect(
      mentionedFileIds([
        `![Screen](/files/${id}/screen%20shot.png) and [again](/files/${id}/x)`,
        null,
        `See https://handbook.example.org/files/${other.toUpperCase()}/plan.pdf`,
        "No files here; /files/not-an-id/x",
      ]),
    ).toEqual([id, other]);
  });
});

describe("file names", () => {
  it("keep the name without its path and without characters that break links", () => {
    expect(cleanFilename("C:\\Users\\ada\\plan (1).pdf")).toBe("plan 1.pdf");
    expect(cleanFilename("../../etc/passwd")).toBe("passwd");
    expect(cleanFilename(".env.example")).toBe(".env.example");
  });

  it("are never empty or only dots, which would be a step up in a URL or a zip", () => {
    for (const name of ["", " ", ".", "..", "a/..", "[..]"]) expect(cleanFilename(name)).toBe("file");
  });
});
