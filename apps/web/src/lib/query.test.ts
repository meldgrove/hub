import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { forgetPreviousPerson } from "./query";

describe("forgetPreviousPerson", () => {
  it("drops the previous person's data when /me answers with someone else", () => {
    const client = new QueryClient();
    forgetPreviousPerson(client);
    client.setQueryData(["me"], { id: "ana" });
    client.setQueryData(["agenda"], ["Ana's meeting"]);
    client.setQueryData(["me"], { id: "ana", name: "Ana" });
    expect(client.getQueryData(["agenda"])).toEqual(["Ana's meeting"]);

    client.setQueryData(["me"], { id: "ben" });
    expect(client.getQueryData(["agenda"])).toBeUndefined();
    expect(client.getQueryData(["me"])).toEqual({ id: "ben" });
  });
});
