// @subject packages/kit/src/secret-redaction/index.ts
// A key an upstream echoes back with characters written as JSON string escapes, once or inside a JSON string that is
// itself escaped, is removed by the exact-value scrub; only the run that spells the key changes, and escaped text that
// spells no key is left as it was written.
import { redactKnownSecrets, secretSafeRedactionMarker, secretScrubReach, secretSpellingTail } from "@orb/kit/secret-redaction";
import { expect, test } from "@orb/testkit/node";

const KEY = "lane-escaped-fixture-key";
const QUOTED_KEY = 'lane"quoted-fixture-key';

/** `text` with its first code unit spelled as a `\u` escape, the way a JSON encoder that escapes it writes it. */
function firstUnitEscaped(text: string): string {
  return `\\u${(text.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}${text.slice(1)}`;
}

/** A string's JSON string spelling: how a JSON document holds it, and how a relay escapes a JSON string again. */
function jsonSpelled(text: string): string {
  return JSON.stringify(text).slice(1, -1);
}

interface Echo {
  readonly before: string;
  readonly spelled: string;
  readonly after: string;
  readonly secret: string;
}

const ECHOES = {
  "one character escaped once": { before: "bad key ", spelled: firstUnitEscaped(KEY), after: " sent", secret: KEY },
  "one character escaped twice": {
    before: String.raw`upstream: {\"message\":\"bad key `,
    spelled: jsonSpelled(firstUnitEscaped(KEY)),
    after: String.raw`\"}`,
    secret: KEY,
  },
  "a quote escaped twice": { before: "upstream: ", spelled: jsonSpelled(jsonSpelled(QUOTED_KEY)), after: " end", secret: QUOTED_KEY },
} as const satisfies Record<string, Echo>;

test.for(Object.entries(ECHOES))("a key echoed with %s is removed and nothing else changes", ([, { before, spelled, after, secret }]) => {
  expect(redactKnownSecrets(`${before}${spelled}${after}`, [secret])).toBe(`${before}${secretSafeRedactionMarker([secret])}${after}`);
});

test("two echoes at different depths, the deeper one first, are both removed in place", () => {
  const marker = secretSafeRedactionMarker([KEY]);
  const deeper = jsonSpelled(firstUnitEscaped(KEY));
  const shallower = firstUnitEscaped(KEY);
  expect(redactKnownSecrets(`a ${deeper} b ${shallower} c`, [KEY])).toBe(`a ${marker} b ${marker} c`);
});

test("escaped text that spells no key is left as it was written", () => {
  const text = String.raw`path C:\new\table, quote \"ok\", accent caf\u00e9, twice \\u0041`;
  expect(redactKnownSecrets(text, [KEY])).toBe(text);
});

test("the over-read reach covers the widest spelling the scrub undoes", () => {
  // Every character escaped, then the whole spelling escaped again: the widest run one key can take.
  const widest = jsonSpelled(KEY.replaceAll(/./gu, (unit) => firstUnitEscaped(unit)));
  expect(secretScrubReach([KEY])).toBeGreaterThanOrEqual(widest.length);
  expect(redactKnownSecrets(`x ${widest} y`, [KEY])).toBe(`x ${secretSafeRedactionMarker([KEY])} y`);
});

test.for(Object.entries(ECHOES))("a stream cut anywhere inside a key echoed with %s holds back the whole open spelling", ([, { before, spelled, secret }]) => {
  for (let cut = 1; cut < spelled.length; cut += 1) {
    expect(secretSpellingTail(`${before}${spelled.slice(0, cut)}`, [secret]), spelled.slice(0, cut)).toBe(cut);
  }
});

test("a stream whose end opens no spelling of a key holds nothing back", () => {
  expect(secretSpellingTail(String.raw`bad key sent, accent caf\u00e9, quote \"ok\"`, [KEY])).toBe(0);
  // Positive control: the same text cut inside the key's first escaped character holds that cut.
  expect(secretSpellingTail(String.raw`bad key sent \u006`, [KEY])).toBe(String.raw`\u006`.length);
});
