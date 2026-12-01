// Property-test inputs for the `@orb/server` shapes this repository generates, reached through
// `@orb/testkit/node/arbitraries`. A suite imports the arbitrary; it never hand-rolls a generator.
//
// The card arbitrary is the EMITTER'S OWN INPUT, not a wire file: `ExportCardFields` is what the export verb
// hands `buildCardV3`, so the generated space is "a live card" rather than "a plausible JSON object". Each
// text field is generated in the form its reader keeps byte-for-byte — non-blank, and for the two readers that
// trim (`creatorNotes`, an at-depth prompt) whitespace-free — because a normalization is a different property
// from the round trip this one asserts. `greetings[0]` is never group-only and the group-only greetings stay
// last: that is the shape `cardGreetings` folds a card back into.
import type { CardDepthPrompt, Greeting } from "@orb/contracts/character";
import type { CharacterHandle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { MAX_INJECTION_DEPTH } from "@orb/kit/injection";
import { MESSAGE_ROLES } from "@orb/kit/message-role";
import type { ExportCardFields } from "@orb/server/primitives/serde/card";
import fc from "fast-check";

/** A card's content text: printable, short, and able to hold a whitespace-only value. */
const freeChars = Array.from("abcdefghijklmnopqrstuvwxyzABC0123456789 _-.:/+");
/** A word: no whitespace, so trimming a value leaves it unchanged. */
const wordChars = Array.from("abcdefghijklmnopqrstuvwxyzABC0123456789_-");

const LINE_MAX = 10;

function join(parts: readonly string[]): string {
  return parts.join("");
}

function anyText(maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...freeChars), { maxLength }).map(join);
}

/** Text a reader keeps unchanged: it holds at least one non-space character, so `nullIfEmpty`/`firstNonEmpty`
 *  return it whole (they test `trim`, they do not return the trimmed form). */
function nonBlank(maxLength: number): fc.Arbitrary<string> {
  return anyText(maxLength).filter((text) => text.trim().length > 0);
}

/** Text no reader trims, for the fields that do (a leading or trailing space would not round-trip). */
function word(maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...wordChars), { minLength: 1, maxLength }).map(join);
}

const nullableText = (maxLength: number): fc.Arbitrary<string | null> => fc.option(nonBlank(maxLength), { nil: null });

const alternate: fc.Arbitrary<Greeting> = nonBlank(LINE_MAX).map((text) => ({ text }));
const groupOnly: fc.Arbitrary<Greeting> = nonBlank(LINE_MAX).map((text) => ({ text, groupOnly: true }));

// The read folds `first_mes`, then the alternates, then the group-only greetings, so only that order comes back:
// every alternate before every group-only, and no group-only entry in the [0] slot (a read would drop its flag and
// append its text to the tail). A blank first message is real when something follows it, which keeps the [0] slot;
// a lone blank first message is no greeting at all.
const followers: fc.Arbitrary<Greeting[]> = fc.oneof(
  fc.array(alternate, { minLength: 1, maxLength: 3 }),
  fc.tuple(fc.array(alternate, { maxLength: 3 }), fc.array(groupOnly, { minLength: 1, maxLength: 3 })).map(([alternates, group]) => [...alternates, ...group]),
);

const greetings: fc.Arbitrary<Greeting[]> = fc.oneof(
  { arbitrary: fc.constant<Greeting[]>([]), weight: 1 },
  {
    arbitrary: fc
      .tuple(alternate, fc.array(alternate, { maxLength: 3 }), fc.array(groupOnly, { maxLength: 3 }))
      .map(([first, alternates, group]) => [first, ...alternates, ...group]),
    weight: 3,
  },
  {
    arbitrary: fc.tuple(anyText(LINE_MAX), followers).map(([first, rest]) => [{ text: first }, ...rest]),
    weight: 1,
  },
);

const depthPrompt: fc.Arbitrary<CardDepthPrompt | null> = fc.option(
  fc.record({
    prompt: word(LINE_MAX),
    depth: fc.integer({ min: 0, max: MAX_INJECTION_DEPTH }),
    role: fc.constantFrom(...MESSAGE_ROLES),
  }),
  { nil: null },
);

// Vendor residue: unknown keys only, because a typed wire key inside the residue is shadowed by the typed
// field on emit (a collision is a different property, and one the residue is meant to lose).
const vendorObject = (keys: readonly string[]): fc.Arbitrary<Record<string, unknown> | null> =>
  fc.option(fc.dictionary(fc.constantFrom(...keys), fc.jsonValue(), { maxKeys: 2 }), { nil: null });

/** One card as the export verb projects it to `buildCardV3`: every field set, the way a live row has it. */
export const exportCardFields: fc.Arbitrary<ExportCardFields> = fc.record({
  handle: fc.constant(castId<CharacterHandle>("aria")),
  name: nonBlank(LINE_MAX),
  description: nullableText(LINE_MAX),
  personality: nullableText(LINE_MAX),
  scenario: nullableText(LINE_MAX),
  greetings,
  exampleMessages: nullableText(LINE_MAX),
  systemPrompt: nullableText(LINE_MAX),
  postHistoryInstructions: nullableText(LINE_MAX),
  creatorNotes: fc.option(word(LINE_MAX), { nil: null }),
  creator: nullableText(LINE_MAX),
  cardVersion: nullableText(LINE_MAX),
  nickname: nullableText(LINE_MAX),
  source: fc.option(fc.array(anyText(LINE_MAX), { maxLength: 3 }), { nil: null }),
  creationDate: fc.option(fc.integer({ min: 0, max: 2_000_000_000 }), { nil: null }),
  modificationDate: fc.option(fc.integer({ min: 0, max: 2_000_000_000 }), { nil: null }),
  starred: fc.boolean(),
  tags: fc.array(anyText(LINE_MAX), { maxLength: 3 }),
  extensions: vendorObject(["vendor_a", "vendor_b"]),
  residualData: vendorObject(["vendor_x", "vendor_y"]),
  regexScripts: fc.constant([]),
  depthPrompt,
  spec: fc.constantFrom("chara_card_v2", "chara_card_v3"),
});
