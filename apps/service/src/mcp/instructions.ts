import { TYPE_LABEL } from "../agents/context.ts";
import type { BrainOverview } from "./brain.ts";

/** Titles per note type in the index; the rest are counted, since search reaches them anyway. */
const MAX_TITLES_PER_TYPE = 40;

/**
 * The `attache mcp` flag a Harness Connection writes into the MCP command of a
 * Harness that gets Attache memory (from a session-start hook, a prompt-time
 * plugin or a managed rule file). That memory already holds the index of the
 * Brain's notes, so the server's instructions leave it out.
 */
export const HARNESS_MEMORY_FLAG = "--harness-memory";

const USAGE = [
  "Attache holds the owner's Brain: curated notes about the people, projects and decisions in their work, plus the evidence behind them.",
  "Search it with `search` before answering anything about the owner's work, people, projects or past decisions, instead of guessing.",
  "Every passage carries its path and line range: cite them, and use `read` to read the whole note or the cited lines.",
].join("\n");

const FROM_MEMORY = "This Harness gets Attache memory in its session context, and the index of the Brain's notes is there.";

export interface InstructionOptions {
  /** The Harness gets Attache memory, which holds the note index (`HARNESS_MEMORY_FLAG`). */
  harnessMemory: boolean;
  /** Why the overview could not be fetched, when it could not. */
  unavailable?: string;
}

/**
 * What a Harness learns when it connects: who the owner is and, for a Harness
 * without Attache memory, which notes the Brain holds, so it knows when
 * searching is worth it. A Harness with Attache memory has that index in its
 * session context already, so it is not repeated here.
 */
export function buildInstructions(overview: BrainOverview | null, opts: InstructionOptions): string {
  if (!overview) return `${USAGE}\n\nThe index of the Brain is missing: ${opts.unavailable ?? "Attache did not answer."}\nThe tools work as soon as Attache runs.\n`;
  const out = [USAGE, ""];
  out.push(overview.owner ? `The owner is ${overview.owner.name}${overview.owner.email ? ` <${overview.owner.email}>` : ""}.` : "The owner has not told Attache who they are yet.");
  if (opts.harnessMemory) return `${out.join("\n")}\n\n${FROM_MEMORY}\n`;
  const byType = new Map<string, string[]>();
  for (const n of overview.notes) byType.set(n.type, [...(byType.get(n.type) ?? []), n.title]);
  if (!byType.size) return `${out.join("\n")}\n\nThe Brain holds no curated notes yet.\n`;
  out.push("", "Notes in the Brain, most recently updated first:");
  for (const [type, titles] of byType) {
    const shown = titles.slice(0, MAX_TITLES_PER_TYPE);
    const more = titles.length - shown.length;
    out.push(`- ${TYPE_LABEL[type] ?? type}: ${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}`);
  }
  return `${out.join("\n")}\n`;
}
