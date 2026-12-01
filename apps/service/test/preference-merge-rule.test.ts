import { describe, expect, it } from "vitest";
import { preferenceMergeRule } from "../src/preferences/merge-rule.ts";
import type { MergeInput } from "../src/replication/seams.ts";

const MAC = "11111111-1111-4111-8111-111111111111";
const PC = "22222222-2222-4222-8222-222222222222";
const PATH = "preferences/meeting-prep-lead-time.json";

const save = (minutes: number, updatedAt: string, machine: string) => `${JSON.stringify({ minutes, source: "set", updatedAt, machine })}\n`;
const merge = (ours: string | null, theirs: string | null) =>
  preferenceMergeRule.merge({ path: PATH, base: save(15, "2026-11-01T00:00:00.000Z", MAC), ours, theirs, local: { id: MAC, name: "Mac" }, remote: { id: PC, name: "PC" }, now: new Date() } satisfies MergeInput);

describe("the Preferences merge rule", () => {
  it("applies to files directly in preferences/ only", () => {
    expect(preferenceMergeRule.appliesTo(PATH)).toBe(true);
    expect(preferenceMergeRule.appliesTo("preferences/home-layout.json")).toBe(true);
    expect(preferenceMergeRule.appliesTo("preferences/nested/x.json")).toBe(false);
    expect(preferenceMergeRule.appliesTo("preferences/notes.md")).toBe(false);
    expect(preferenceMergeRule.appliesTo("memory/preferences/x.json")).toBe(false);
  });

  it("keeps the later save whole, whichever side it is on", () => {
    const earlier = save(30, "2026-11-18T10:00:00.000Z", MAC);
    const later = save(45, "2026-11-18T10:01:00.000Z", PC);
    expect(merge(earlier, later)).toEqual({ content: later });
    expect(merge(later, earlier)).toEqual({ content: later });
  });

  it("gives a tie to the Machine whose id sorts last, on both sides", () => {
    const mac = save(30, "2026-11-18T10:00:00.000Z", MAC);
    const pc = save(45, "2026-11-18T10:00:00.000Z", PC);
    expect(merge(mac, pc)).toEqual({ content: pc });
    expect(merge(pc, mac)).toEqual({ content: pc });
  });

  it("keeps a save over a deletion (a Reset), on either side", () => {
    const kept = save(30, "2026-11-18T10:00:00.000Z", MAC);
    expect(merge(null, kept)).toEqual({ content: kept });
    expect(merge(kept, null)).toEqual({ content: kept });
  });

  it("keeps the side that reads over one that does not", () => {
    const kept = save(30, "2026-11-18T10:00:00.000Z", MAC);
    expect(merge("not json", kept)).toEqual({ content: kept });
    expect(merge(kept, JSON.stringify({ minutes: 45 }))).toEqual({ content: kept });
    expect(merge("not json", "{}")).toBeNull();
  });
});
