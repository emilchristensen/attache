import { describe, expect, it } from "vitest";
import type { MemoryAuditReport, RulesAuditView } from "@attache/contracts";
import { caughtOnWords, conditionsHelpWords, factGroups, groupCountWords, keptOutWords, matchesWords, originWords, type FactGroup } from "../src/rules-audit.ts";

describe("keptOutWords: how often a Noise rule matched, as its row says it", () => {
  it.each([
    [0, 7, "Kept nothing out in 7 days"],
    [1, 7, "Kept 1 thing out in 7 days"],
    [2, 7, "Kept 2 things out in 7 days"],
    [12, 1, "Kept 12 things out in 1 day"],
    [0, 1, "Kept nothing out in 1 day"],
  ])("%i matches in %i days", (matches, days, words) => {
    expect(keptOutWords(matches, days)).toBe(words);
  });
});

describe("matchesWords: how often a rule matched, as its row says it, and what its list is called", () => {
  it.each([
    ["noise", 0, 7, { count: "Kept nothing out in 7 days", list: "Kept out" }],
    ["noise", 3, 7, { count: "Kept 3 things out in 7 days", list: "Kept out" }],
    ["signal", 0, 7, { count: "Brought nothing forward in 7 days", list: "Brought forward" }],
    ["signal", 1, 7, { count: "Brought 1 thing forward in 7 days", list: "Brought forward" }],
    ["signal", 4, 1, { count: "Brought 4 things forward in 1 day", list: "Brought forward" }],
  ] as const)("a %s rule with %i matches in %i days", (kind, matches, days, words) => {
    expect(matchesWords(kind, matches, days)).toEqual(words);
  });
});

describe("conditionsHelpWords: what the conditions of a rule from a source may say, under the Audit's field", () => {
  it.each([
    ["gmail", "Gmail reads thread, sender, sender domain, category, kind. Put each value in backticks and join conditions with “and”; every condition must hold."],
    ["github", "GitHub reads item, author, repository, label, kind, and the flag bot author. Put each value in backticks, write a flag as “has” and its name, and join conditions with “and”; every condition must hold."],
    ["slack", "Slack reads thread, person, channel, kind, and the flags bot author, direct message flag. Put each value in backticks, write a flag as “has” and its name, and join conditions with “and”; every condition must hold."],
  ] as const)("%s", (source, words) => {
    expect(conditionsHelpWords(source)).toBe(words);
  });
});

describe("caughtOnWords: where what rules matched is listed", () => {
  const view = (caughtOn: RulesAuditView["caughtOn"]): RulesAuditView => ({ rules: [], caughtOn, keptDays: 7 });

  it.each([
    ["this Machine reads the Connections", { thisMachine: true, machine: { id: "m1", name: "Mac" } }, { here: true, words: "Rules run on this Machine, which reads your Connections. What a rule kept out or brought forward is listed here for 7 days." }],
    ["another Machine reads them", { thisMachine: false, machine: { id: "m2", name: "Office PC" } }, { here: false, words: "Rules run on Office PC, which reads your Connections. What a rule kept out or brought forward is listed in the Audit there." }],
    ["no Machine reads them yet", { thisMachine: false, machine: null }, { here: false, words: "No Machine reads your Connections yet, so no rule has matched anything." }],
  ] as const)("%s", (_, caughtOn, expected) => {
    expect(caughtOnWords(view(caughtOn))).toEqual(expected);
  });
});

describe("originWords: who made a rule, and when", () => {
  it.each([
    [{ kind: "not_for_me", date: "2026-11-30" }, "Not for me, 30 Nov 2026"],
    [{ kind: "typed", date: null }, "Typed"],
    [{ kind: "by_hand", date: null }, "By hand"],
    [{ kind: "learned", date: "2026-01-02" }, "Learned and accepted, 2 Jan 2026"],
  ] as const)("%j", (origin, words) => {
    expect(originWords(origin)).toBe(words);
  });
});

describe("factGroups: what the fact audit found, grouped as the Audit lists it", () => {
  const entry = (subject: string, flags: string[]) => ({ subject, value: `${subject} value`, date: "2026-01-01", review: null, ageDays: 10, source: null, line: 5, flags, newerEvidence: [] });
  const report = (findings: MemoryAuditReport["findings"], possibleDuplicates: MemoryAuditReport["possibleDuplicates"] = []): MemoryAuditReport => ({ generatedAt: "", dataFolder: "", notes: findings.length, entries: 0, counts: {}, findings, possibleDuplicates });
  const note = (relPath: string, title: string, entries: ReturnType<typeof entry>[]) => ({ relPath, absPath: `/d/${relPath}`, title, type: "project", inSessionIndex: false, flags: [], entries });

  it("lists each flagged fact under its group, in a fixed order, and leaves out empty groups and clean facts", () => {
    const groups = factGroups(
      report([
        note("memory/projects/atlas.md", "Atlas", [entry("Owner", ["unsourced"]), entry("Launch", ["stale", "unsourced"]), entry("Budget", [])]),
        note("memory/people/nora.md", "Nora", [entry("Role", ["missing-source"])]),
      ]),
    );
    expect(groups.map((g) => [g.id, g.label, g.items.map((i) => `${i.title}: ${i.subject}`)])).toEqual([
      ["stale", "Past their Review date", ["Atlas: Launch"]],
      ["missing-source", "Source no longer there", ["Nora: Role"]],
      ["unsourced", "No source", ["Atlas: Owner", "Atlas: Launch"]],
    ]);
    expect(groups[0]!.items[0]).toEqual({ relPath: "memory/projects/atlas.md", title: "Atlas", subject: "Launch", value: "Launch value" });
  });

  it("lists a subject written twice once per entry, and notes that may be the same note by each path", () => {
    const groups = factGroups(report([note("memory/notes/a.md", "A", [entry("Topic", ["duplicate-subject"]), entry("Topic", ["duplicate-subject"])])], [{ title: "Atlas", relPaths: ["memory/projects/atlas.md", "memory/projects/atlas-2.md"] }]));
    expect(groups.map((g) => [g.id, g.items.length])).toEqual([
      ["duplicate-subject", 2],
      ["duplicate-note", 2],
    ]);
    expect(groups[1]).toMatchObject({ label: "Notes that may be the same", items: [{ relPath: "memory/projects/atlas.md", title: "Atlas", subject: null, value: null }, { relPath: "memory/projects/atlas-2.md" }] });
  });

  it("is empty when nothing is flagged", () => {
    expect(factGroups(report([note("memory/notes/a.md", "A", [entry("Topic", [])])]))).toEqual([]);
  });
});

describe("groupCountWords: how many a group of findings holds", () => {
  const item = { relPath: "memory/notes/a.md", title: "A", subject: "S", value: "v" };
  it.each([
    ["stale", 1, "1 fact"],
    ["unsourced", 3, "3 facts"],
    ["duplicate-note", 1, "1 note"],
    ["duplicate-note", 2, "2 notes"],
  ] as const)("%s with %i", (id, n, words) => {
    const group: FactGroup = { id, label: "", items: Array.from({ length: n }, () => item) };
    expect(groupCountWords(group)).toBe(words);
  });
});
