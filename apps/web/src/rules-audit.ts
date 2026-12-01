import { plural, RULE_ORIGIN_WORDS, ruleFieldsAndFlags, RULE_SOURCE_LABELS, type MemoryAuditReport, type Rule, type RuleKind, type RuleSource, type RulesAuditView } from "@attache/contracts";

/**
 * What a rule did to `matches` things, e.g. "kept 2 things out" or "brought nothing forward": the one wording the
 * Audit's counts and a draft's preview share.
 */
export function ruleDidWords(kind: RuleKind, matches: number): string {
  const what = matches === 0 ? "nothing" : plural(matches, "thing");
  return kind === "noise" ? `kept ${what} out` : `brought ${what} forward`;
}

const capitalized = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** How often a Noise rule kept something out on this Machine, e.g. "Kept 2 things out in 7 days". */
export function keptOutWords(matches: number, keptDays: number): string {
  return `${capitalized(ruleDidWords("noise", matches))} in ${plural(keptDays, "day")}`;
}

/** A rule's count as its row says it, and the name of the list it opens: what a Noise rule kept out, or what a Signal rule brought forward. */
export function matchesWords(kind: RuleKind, matches: number, keptDays: number): { count: string; list: string } {
  return { count: `${capitalized(ruleDidWords(kind, matches))} in ${plural(keptDays, "day")}`, list: kind === "noise" ? "Kept out" : "Brought forward" };
}

/**
 * Where what rules matched is listed: rules run on the Reader, so only the Reader
 * has a caught list; another Machine names it instead.
 */
export function caughtOnWords(view: RulesAuditView): { here: boolean; words: string } {
  const { thisMachine, machine } = view.caughtOn;
  if (thisMachine) return { here: true, words: `Rules run on this Machine, which reads your Connections. What a rule kept out or brought forward is listed here for ${plural(view.keptDays, "day")}.` };
  if (!machine) return { here: false, words: "No Machine reads your Connections yet, so no rule has matched anything." };
  return { here: false, words: `Rules run on ${machine.name}, which reads your Connections. What a rule kept out or brought forward is listed in the Audit there.` };
}

/**
 * The help under the Audit's Conditions field: the fields a source's conditions may
 * name, and its flags, which are written "has" and the flag's name with no value.
 */
export function conditionsHelpWords(source: RuleSource): string {
  const vocabulary = ruleFieldsAndFlags(source);
  const fields = vocabulary.fields.map((f) => f.label);
  const flags = vocabulary.flags.map((f) => f.label);
  const reads = flags.length === 0 ? fields.join(", ") : `${fields.join(", ")}, and the ${flags.length === 1 ? "flag" : "flags"} ${flags.join(", ")}`;
  const how = flags.length === 0 ? "Put each value in backticks and join" : "Put each value in backticks, write a flag as “has” and its name, and join";
  return `${RULE_SOURCE_LABELS[source]} reads ${reads}. ${how} conditions with “and”; every condition must hold.`;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Who made a rule and when, e.g. "Not for me, 30 Nov 2026". */
export function originWords(origin: Rule["origin"]): string {
  const words = RULE_ORIGIN_WORDS[origin.kind];
  return origin.date ? `${words}, ${day.format(new Date(`${origin.date}T00:00:00Z`))}` : words;
}

/** One finding of the fact audit: a fact in a note, or a whole note that may duplicate another. */
export interface FactItem {
  relPath: string;
  title: string;
  subject: string | null;
  value: string | null;
}

export interface FactGroup {
  id: "stale" | "missing-source" | "duplicate-subject" | "unsourced" | "duplicate-note";
  label: string;
  items: FactItem[];
}

/** The fact audit's flags, in the order the Audit lists them: what most needs checking first. */
const FACT_FLAGS: ReadonlyArray<{ id: Exclude<FactGroup["id"], "duplicate-note">; label: string }> = [
  { id: "stale", label: "Past their Review date" },
  { id: "missing-source", label: "Source no longer there" },
  { id: "duplicate-subject", label: "Same subject twice in a note" },
  { id: "unsourced", label: "No source" },
];

/** What `GET /memory/audit` found, grouped by flag; groups with nothing in them are left out. */
export function factGroups(report: MemoryAuditReport): FactGroup[] {
  const flagged = FACT_FLAGS.map(({ id, label }) => ({
    id,
    label,
    items: report.findings.flatMap((f) => f.entries.filter((e) => e.flags.includes(id)).map((e) => ({ relPath: f.relPath, title: f.title, subject: e.subject, value: e.value }))),
  }));
  const notes: FactGroup = {
    id: "duplicate-note",
    label: "Notes that may be the same",
    items: report.possibleDuplicates.flatMap((d) => d.relPaths.map((relPath) => ({ relPath, title: d.title, subject: null, value: null }))),
  };
  return [...flagged, notes].filter((g) => g.items.length > 0);
}

/** How many a group holds, e.g. "1 fact" or "2 notes". */
export function groupCountWords(group: FactGroup): string {
  return plural(group.items.length, group.id === "duplicate-note" ? "note" : "fact");
}
