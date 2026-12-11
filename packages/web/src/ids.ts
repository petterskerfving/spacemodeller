// Ids for entities this client creates in a shared model: the core's ULIDs, made from
// the clock and random bytes. Not pure, so not in the authoring layer: the session is
// given `ulid` as its source of new ids.

import { ulid as makeUlid } from "@space-model/core";

export function ulid(
  now: number = Date.now(),
  random: (n: number) => Uint8Array = (n) =>
    crypto.getRandomValues(new Uint8Array(n)),
): string {
  return makeUlid(now, random);
}
