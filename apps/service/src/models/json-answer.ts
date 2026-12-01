/**
 * Reading a model's JSON answer, the one way every caller reads it: the answer is untrusted, so each caller still
 * checks the fields it needs.
 */

/** The answer without a Markdown code fence around it, which models add even when asked not to. */
export function withoutFence(answer: string): string {
  return answer
    .trim()
    .replace(/^```[\w-]*\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

/** The text as one JSON object; null when it is not JSON, or JSON of another shape (an array, a string). */
export function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    // Not JSON: the caller says what an unreadable answer means for it.
    return null;
  }
}

/** A whole answer as one JSON object, fenced or not; null when it does not read as one. */
export function readJsonObject(answer: string): Record<string, unknown> | null {
  return jsonObject(withoutFence(answer));
}
