import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { refreshCrm } from "./crm-account";

const REQUEST_A = "0b5a3e5e-3c1f-4d8e-9f3a-444444444444";
const REQUEST_B = "0b5a3e5e-3c1f-4d8e-9f3a-555555555555";

describe("refreshCrm", () => {
  it("reads the Connections, the follow-ups, the connected AI apps and every sign-in request again", () => {
    const client = new QueryClient();
    const again = [
      ["connections"],
      ["crm-follow-ups", "binding"],
      ["agent-apps"],
      ["oauth-request", REQUEST_A],
      ["oauth-request", REQUEST_B],
    ];
    const kept = [
      ["crm-policy"],
      ["service-tokens"],
      ["agent-activity", "", 50, 0],
      ["overview", "meetings"],
    ];
    for (const key of [...again, ...kept]) client.setQueryData(key, {});

    refreshCrm(client);

    const invalidated = (key: unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(again.filter((key) => !invalidated(key))).toEqual([]);
    expect(kept.filter((key) => invalidated(key))).toEqual([]);
  });
});
