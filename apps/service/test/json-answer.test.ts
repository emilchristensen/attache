import { describe, expect, it } from "vitest";
import { readJsonObject } from "../src/models/json-answer.ts";

describe("a model's JSON answer", () => {
  it.each<[string, string, Record<string, unknown> | null]>([
    ["a bare object", '{"words":"x","agrees":true}', { words: "x", agrees: true }],
    ["fenced as json", '```json\n{"source":"gmail"}\n```', { source: "gmail" }],
    ["fenced without a language, with space around", '  ```\n{"a":1}\n```  ', { a: 1 }],
    ["an array is not an object", "[1,2]", null],
    ["a string is not an object", '"yes"', null],
    ["prose is unreadable", "Sure! Here is the rule.", null],
  ])("%s", (_, answer, expected) => {
    expect(readJsonObject(answer)).toEqual(expected);
  });
});
