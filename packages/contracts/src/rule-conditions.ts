import { operatorFits, RULE_FIELDS, RULE_OPERATOR_WORDS, RULE_SOURCE_LABELS, type RuleCondition, type RuleField, type RuleOperator, type RuleSource } from "./rules.ts";

/**
 * A rule's conditions as its note writes them, one readable line that parses
 * back to the same data:
 *
 *   sender domain ends with `shop.example` and kind is `gmail_thread`
 *   channel is one of `#bolia-releases`, `#deploys`
 *   has <flag>
 *
 * A condition is a field's label, an operator and its value in backticks (a list
 * of them for "is one of"); conditions are joined by "and". Field and operator
 * words are read in any case. A value never holds a backtick.
 */

export type ParsedConditions = { ok: true; conditions: RuleCondition[] } | { ok: false; message: string };

/** Operators in the order the parser tries them: "is one of" before "is". */
const OPERATORS: readonly RuleOperator[] = ["is_one_of", "ends_with", "is"];

/** A rule in plain words, as the Audit and a draft say it: its source and its conditions without the backticks. */
export function conditionsWords(source: RuleSource, conditions: readonly RuleCondition[]): string {
  return `${RULE_SOURCE_LABELS[source]}: ${conditionsText(source, conditions).replace(/`/g, "")}`;
}

export function conditionsText(source: RuleSource, conditions: readonly RuleCondition[]): string {
  return conditions.map((c) => conditionText(source, c)).join(" and ");
}

function conditionText(source: RuleSource, c: RuleCondition): string {
  const f = RULE_FIELDS[source].find((x) => x.id === c.field);
  if (!f) throw new Error(`${RULE_SOURCE_LABELS[source]} has no field "${c.field}"`);
  if (!operatorFits(c.op, f.value)) throw new Error(`"${f.label}" does not take "${RULE_OPERATOR_WORDS[c.op]}"`);
  if (c.op === "has") return `has ${f.label}`;
  const values = c.op === "is_one_of" ? c.values : [c.value];
  for (const v of values) if (v.includes("`") || !v.trim()) throw new Error(`A rule value must not be empty or hold a backtick: ${JSON.stringify(v)}`);
  return `${f.label} ${RULE_OPERATOR_WORDS[c.op]} ${values.map((v) => `\`${v}\``).join(", ")}`;
}

export function parseConditions(source: RuleSource, text: string): ParsedConditions {
  const s = text.trim();
  if (!s) return { ok: false, message: "The rule has no conditions." };
  const fields = [...RULE_FIELDS[source]].sort((a, b) => b.label.length - a.label.length);
  const conditions: RuleCondition[] = [];
  let at = 0;
  for (;;) {
    const one = parseOne(source, fields, s, at);
    if (!one.ok) return one;
    conditions.push(one.condition);
    at = skipSpaces(s, one.end);
    if (at >= s.length) return { ok: true, conditions };
    const and = /^and\s+/i.exec(s.slice(at));
    if (!and) return { ok: false, message: `Join conditions with "and": cannot read "${s.slice(at)}".` };
    at += and[0].length;
  }
}

type One = { ok: true; condition: RuleCondition; end: number } | { ok: false; message: string };

function parseOne(source: RuleSource, fields: readonly RuleField[], s: string, start: number): One {
  const rest = s.slice(start);
  const lower = rest.toLowerCase();
  if (/^has\s/i.test(rest)) {
    const after = rest.slice(3).trimStart();
    const flag = fields.find((f) => after.toLowerCase().startsWith(f.label) && boundary(after, f.label.length));
    if (!flag || flag.value !== "flag") return { ok: false, message: `"has" names a flag, and ${RULE_SOURCE_LABELS[source]} reads no flag called "${after.split(/\s+and\s+/i)[0]}".` };
    return { ok: true, condition: { field: flag.id, op: "has" }, end: start + (rest.length - after.length) + flag.label.length };
  }
  const f = fields.find((x) => lower.startsWith(`${x.label} `));
  if (!f) return { ok: false, message: `${RULE_SOURCE_LABELS[source]} has no field at "${rest}". Its fields: ${RULE_FIELDS[source].map((x) => x.label).join(", ")}.` };
  let at = skipSpaces(rest, f.label.length);
  const op = OPERATORS.find((o) => rest.slice(at).toLowerCase().startsWith(`${RULE_OPERATOR_WORDS[o]} `) || rest.slice(at).toLowerCase() === RULE_OPERATOR_WORDS[o]);
  if (!op) return { ok: false, message: `After "${f.label}" comes is, is one of or ends with: cannot read "${rest.slice(at)}".` };
  if (!operatorFits(op, f.value)) return { ok: false, message: `"${f.label}" does not take "${RULE_OPERATOR_WORDS[op]}".` };
  at = skipSpaces(rest, at + RULE_OPERATOR_WORDS[op].length);
  const values: string[] = [];
  for (;;) {
    if (rest[at] !== "`") return { ok: false, message: `Put each value in backticks, as in ${f.label} ${RULE_OPERATOR_WORDS[op]} \`value\`.` };
    const close = rest.indexOf("`", at + 1);
    if (close < 0) return { ok: false, message: "A value's closing backtick is missing." };
    const value = rest.slice(at + 1, close).trim();
    if (!value) return { ok: false, message: `A value of "${f.label}" is empty.` };
    values.push(value);
    at = close + 1;
    const comma = /^\s*,\s*/.exec(rest.slice(at));
    if (!comma || op !== "is_one_of") break;
    at += comma[0].length;
  }
  if (op !== "is_one_of" && /^\s*,/.test(rest.slice(at))) return { ok: false, message: `"${f.label} ${RULE_OPERATOR_WORDS[op]}" takes one value; use "is one of" for several, or "and" between conditions.` };
  const condition: RuleCondition = op === "is_one_of" ? { field: f.id, op, values } : { field: f.id, op, value: values[0]! };
  return { ok: true, condition, end: start + at };
}

const skipSpaces = (s: string, at: number): number => {
  while (at < s.length && /\s/.test(s[at]!)) at++;
  return at;
};

const boundary = (s: string, at: number): boolean => at >= s.length || /\s/.test(s[at]!);
