// Ids for entities a client creates in a shared model: ULIDs, so two clients never pick
// the same one and none has to ask the server first. Not pure, so not in the authoring
// layer: the session is given `ulid` as its source of new ids.

/** Crockford's base 32, as ULIDs use. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A ULID: 10 characters of time in milliseconds, then 16 random ones, 26 in all. Ids
 * made later sort after earlier ones (within one millisecond, in no particular order).
 */
export function ulid(
  now: number = Date.now(),
  random: (n: number) => Uint8Array = (n) =>
    crypto.getRandomValues(new Uint8Array(n)),
): string {
  let time = "";
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = (ALPHABET[t % 32] ?? "0") + time;
    t = Math.floor(t / 32);
  }
  // 256 is a multiple of 32, so taking each byte modulo 32 is unbiased.
  const rest = [...random(16)].map((b) => ALPHABET[b % 32] ?? "0").join("");
  return time + rest;
}
