/**
 * A Heads-up occurrence's id: one Heads-up for one Inbox item over one timely window, so the same meeting's prep is
 * one occurrence however often For you now is worked out, on whichever Machine. The id is a hash of the item's key,
 * the reason and the instant the reason is about, and nothing else: no clock, zone, Machine or item data that changes
 * while the occurrence lasts.
 *
 * Stored interaction history refers to these ids, so the hash and its input never change once released.
 */

export interface HeadsUpOccurrence {
  /** The Inbox item's `key`, the same on every Machine. */
  itemKey: string;
  /** The For you now reason, such as "meeting-prep". */
  reason: string;
  /**
   * The instant the reason is about, as an ISO 8601 instant in UTC (`toISOString()`), or a bare date ("2026-11-18")
   * when the reason is about a day.
   */
  about: string;
}

// FNV-1a, 128-bit (http://www.isthe.com/chongo/tech/comp/fnv/): deterministic, synchronous and the same in the
// service and the browser, with no collision to fear among the occurrences one Machine sees.
const FNV_OFFSET = 0x6c62272e07bb014262b821756295c58dn;
const FNV_PRIME = 0x0000000001000000000000000000013bn;
const MASK_128 = (1n << 128n) - 1n;

/** The UTF-8 bytes of `text`, so the hash reads the same bytes in every JavaScript runtime. */
function utf8(text: string): number[] {
  return [...text].flatMap((char) => {
    const c = char.codePointAt(0)!;
    if (c < 0x80) return [c];
    if (c < 0x800) return [0xc0 | (c >> 6), 0x80 | (c & 0x3f)];
    if (c < 0x10000) return [0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)];
    return [0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)];
  });
}

/** FNV-1a over the UTF-8 bytes of `text`, as 32 lowercase hex digits. */
function fnv1a128(text: string): string {
  const hash = utf8(text).reduce((h, byte) => ((h ^ BigInt(byte)) * FNV_PRIME) & MASK_128, FNV_OFFSET);
  return hash.toString(16).padStart(32, "0");
}

/** The occurrence's id: 32 hex digits. The parts are joined as a JSON array, so no key can run into the reason. */
export function headsUpOccurrenceId({ itemKey, reason, about }: HeadsUpOccurrence): string {
  return fnv1a128(JSON.stringify([itemKey, reason, about]));
}
