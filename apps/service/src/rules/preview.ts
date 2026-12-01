import { RULE_PREVIEW_EXAMPLES, ruleField, type RuleCondition, type RuleKind, type RulePreview, type RuleSource, type RuleWarning } from "@attache/contracts";
import type { Db } from "../core/db.ts";
import type { Observation } from "../connectors/types.ts";
import { fromOf } from "./intake.ts";
import { matchFacts } from "./matcher.ts";
import { observationFacts, type RuleFacts } from "./observation-facts.ts";

/** How far back a draft's preview looks: the same week the caught list keeps. */
export const PREVIEW_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;

interface Row {
  kind: string;
  external_id: string;
  title: string;
  url: string | null;
  author: string | null;
  data: string;
  occurred_at: string | null;
  observed_at: string;
}

const observationOf = (r: Row): Observation => ({
  kind: r.kind,
  externalId: r.external_id,
  title: r.title,
  ...(r.url ? { url: r.url } : {}),
  ...(r.author ? { author: r.author } : {}),
  ...(r.occurred_at ? { occurredAt: r.occurred_at } : {}),
  data: parseData(r.data),
  fingerprintParts: [],
});

function parseData(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    // A row written by an older release, or redacted past reading: it reports no facts beyond its columns.
    return {};
  }
}

/** The observations this Machine stored from a source's Connections since `since`, newest first. */
export function storedObservations(db: Db, source: RuleSource, since?: Date): Observation[] {
  const rows = db
    .prepare(
      `select o.kind, o.external_id, o.title, o.url, o.author, o.data, o.occurred_at, o.observed_at
       from observations o join connections c on c.id = o.connection_id
       where c.kind = ? and o.observed_at >= ? order by coalesce(o.occurred_at, o.observed_at) desc`,
    )
    .all(source, since?.toISOString() ?? "") as unknown as Row[];
  return rows.map(observationOf);
}

/**
 * A drafted rule's preview: how many observations this Machine stored in the last `PREVIEW_DAYS` it would match, and
 * the newest few. What a Noise rule already keeps out was never stored, so it is not counted.
 */
export function previewRule(db: Db, now: Date, rule: { kind: RuleKind; source: RuleSource; conditions: RuleCondition[] }): RulePreview {
  const matched = storedObservations(db, rule.source, new Date(now.getTime() - PREVIEW_DAYS * DAY_MS)).filter(
    (o) => matchFacts(rule.source, observationFacts(rule.source, o), [{ id: "draft", ...rule }]).verdict !== "none",
  );
  return {
    matches: matched.length,
    days: PREVIEW_DAYS,
    examples: matched.slice(0, RULE_PREVIEW_EXAMPLES).map((o) => ({ source: rule.source, from: fromOf(rule.source, o), subject: o.title, url: o.url ?? null, at: o.occurredAt ?? now.toISOString() })),
  };
}

/**
 * The places a Signal rule names that no Connection reads (spec #158): each value of a place condition (channel,
 * repository, project, space, domain, series, organiser) that nothing read from the source reports. `read` is what
 * this Machine read from that source's Connections; empty when none is connected. A Noise rule gets no warning:
 * keeping out what Attache does not read is harmless.
 */
export function unreadPlaces(rule: { kind: RuleKind; source: RuleSource; conditions: RuleCondition[] }, read: readonly RuleFacts[]): RuleWarning[] {
  if (rule.kind !== "signal") return [];
  const values = rule.conditions.flatMap((c) => {
    if (ruleField(rule.source, c.field)?.specificity !== "place" || c.op === "has") return [];
    return c.op === "is_one_of" ? c.values.map((value) => ({ value, one: { field: c.field, op: "is", value } as RuleCondition })) : [{ value: c.value, one: c }];
  });
  return values
    .filter(({ one }) => !read.some((facts) => matchFacts(rule.source, facts, [{ id: "place", kind: "signal", source: rule.source, conditions: [one] }]).verdict !== "none"))
    .map(({ value }) => ({ code: "unread_place" as const, message: `Attache doesn't read ${value}. Add it in Connections.` }));
}
