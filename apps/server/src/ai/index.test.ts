import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, extractJson, generateJson, type AiClient, type JsonRequest } from ".";

const request = {
  model: "test-model",
  system: "Reply with JSON.",
  prompt: "Hello",
  schemaName: "test",
  jsonSchema: { type: "object" },
};

function client(...replies: (string | { refused: true })[]) {
  const calls: JsonRequest[] = [];
  const fake: AiClient = {
    chatJson: async (input) => {
      calls.push(input);
      const reply = replies.shift() ?? "";
      return typeof reply === "string"
        ? { text: reply, inputTokens: 10, outputTokens: 2, refused: false }
        : { text: "", inputTokens: 10, outputTokens: 0, refused: true };
    },
  };
  return { fake, calls };
}

describe("extractJson", () => {
  it("reads plain, fenced and surrounded JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Here you go: {"a":3} — done')).toEqual({ a: 3 });
    expect(() => extractJson("no json")).toThrow();
  });
});

describe("generateJson", () => {
  const schema = z.object({ ok: z.boolean() });

  it("asks once more with the problem, then succeeds", async () => {
    const { fake, calls } = client('{"ok":"yes"}', '{"ok":true}');
    const result = await generateJson(fake, request, schema);
    expect(result).toEqual({ value: { ok: true }, inputTokens: 20, outputTokens: 4 });
    expect(calls[0]!.correction).toBeUndefined();
    expect(calls[1]!.correction).toMatchObject({ reply: '{"ok":"yes"}' });
    expect(calls[1]!.correction!.problem).toContain("ok:");
  });

  it("fails after the correction round", async () => {
    const { fake, calls } = client("nothing", "still nothing");
    await expect(generateJson(fake, request, schema)).rejects.toMatchObject({ code: "invalid_output" });
    expect(calls).toHaveLength(2);
  });

  it("stops when the model declines", async () => {
    const { fake } = client({ refused: true });
    await expect(generateJson(fake, request, schema)).rejects.toBeInstanceOf(AiError);
  });
});
