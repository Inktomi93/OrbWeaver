// The chip lists' typed form of a sequence: `\n` and `\t` stand for a newline and a tab and `\\` for a
// backslash, so a stop sequence or DRY breaker that is whitespace can be typed and read back.

import { readOwnKey } from "@orb/kit/objects";

const DECODED = { n: "\n", t: "\t", "\\": "\\" } as const satisfies Readonly<Record<string, string>>;
const ENCODED = { "\n": "\\n", "\t": "\\t", "\\": "\\\\" } as const satisfies Readonly<Record<string, string>>;

export function decodeSequence(typed: string): string {
  return typed.replaceAll(/\\([nt\\])/gu, (pair: string, letter: string) => readOwnKey(DECODED, letter) ?? pair);
}

export function encodeSequence(sequence: string): string {
  return sequence.replaceAll(/[\n\t\\]/gu, (character: string) => readOwnKey(ENCODED, character) ?? character);
}
