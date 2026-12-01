import { plural, RULE_BRAIN_FORMAT_WORDS, RULE_NEEDS_MODEL_WORDS, type RuleKind, type RulePreview, type RuleTyping } from "@attache/contracts";
import { ruleDidWords } from "./rules-audit.ts";

/** What a drafted rule would have done to what this Machine read, e.g. "Would have kept 3 things out of what this Machine read in 7 days." */
export function previewWords(kind: RuleKind, preview: RulePreview): string {
  return `Would have ${ruleDidWords(kind, preview.matches)} of what this Machine read in ${plural(preview.days, "day")}.`;
}

/** Why a rule cannot be typed here now; null when it can. A missing model is said first: it is the one the owner can fix here. */
export function typingWords(typing: RuleTyping): string | null {
  if (!typing.model) return RULE_NEEDS_MODEL_WORDS;
  if (!typing.writable) return RULE_BRAIN_FORMAT_WORDS;
  return null;
}

/** The events after which typing may have become possible or impossible: a model connected or gone, the Brain format moving. */
export const TYPING_EVENTS = ["connections.changed", "replication.changed", "config.changed"];

/** What Not for me is confirmed with: one of the item's offered scopes, or a rule drafted from the owner's own words. */
export type NotForMeChoice = { scope: string } | { rule: { words: string; conditions: string } };
