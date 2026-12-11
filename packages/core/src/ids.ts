// ULIDs for entities a client creates in a shared model, so two clients never pick the
// same id and none has to ask the server first. Pure: the client gives the time and the
// random bytes, since the core uses no clock or randomness of its own.

/** Crockford's base 32, as ULIDs use. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A ULID: 10 characters of `now` (milliseconds), then 16 made from `random`'s bytes, 26
 * in all. Ids made later sort after earlier ones (within one millisecond, in no
 * particular order).
 */
export function ulid(now: number, random: (n: number) => Uint8Array): string {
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
