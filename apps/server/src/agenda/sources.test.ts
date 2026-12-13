import { describe, expect, it } from "vitest";
import { AGENDA_SOURCE_MODULES } from "@hub/shared/api/agenda";
import { MODULES } from "../modules";

describe("agenda sources", () => {
  /*
   * A source is read from the module that offers it, and it is there while
   * the module the shared map names is active: the two have to agree. A
   * second module offering a source would replace the first unnoticed.
   */
  it("are offered once each, by the module the shared map names", () => {
    const offered = MODULES.flatMap((module) =>
      (module.agenda ?? []).map((source) => `${source.id}: ${module.id}`),
    );
    const named = Object.entries(AGENDA_SOURCE_MODULES).map(([source, module]) => `${source}: ${module}`);
    expect(offered.sort()).toEqual(named.sort());
  });
});
