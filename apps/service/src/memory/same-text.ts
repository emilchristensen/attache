import { oneLine } from "../core/text.ts";

/** Whether two values say the same thing: spacing does not count, case does. */
export function sameText(a: string, b: string): boolean {
  return oneLine(a) === oneLine(b);
}

/** Text compared as the owner would read it: neither case nor spacing makes two passages different. */
export function looseText(text: string): string {
  return oneLine(text).toLowerCase();
}
