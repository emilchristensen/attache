import { describe, expect, it } from "vitest";
import { previewWords, typingWords } from "../src/rule-draft.ts";

describe("previewWords: what a drafted rule would have matched, as its preview says it", () => {
  it.each([
    ["noise", 0, 7, "Would have kept nothing out of what this Machine read in 7 days."],
    ["noise", 1, 7, "Would have kept 1 thing out of what this Machine read in 7 days."],
    ["noise", 3, 7, "Would have kept 3 things out of what this Machine read in 7 days."],
    ["signal", 0, 7, "Would have brought nothing forward of what this Machine read in 7 days."],
    ["signal", 2, 1, "Would have brought 2 things forward of what this Machine read in 1 day."],
  ] as const)("%s, %i matches in %i days", (kind, matches, days, words) => {
    expect(previewWords(kind, { matches, days, examples: [] })).toBe(words);
  });
});

describe("typingWords: why a rule cannot be typed here now", () => {
  it.each([
    [{ model: true, writable: true }, null],
    [{ model: false, writable: true }, "Typing a rule needs a model. Connect one in Connections."],
    [{ model: true, writable: false }, "A rule must be readable on every Machine. Update Attache on your other Machines, then try again."],
    [{ model: false, writable: false }, "Typing a rule needs a model. Connect one in Connections."],
  ])("%j", (typing, words) => {
    expect(typingWords(typing)).toBe(words);
  });
});
