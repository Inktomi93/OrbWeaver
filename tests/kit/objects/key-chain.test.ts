// @subject packages/kit/src/objects/index.ts
// A key chain reads and writes a typed shape one own key or list index at a time. A read never reaches an inherited
// member, a write mints every record and list it passes through and never touches a prototype, and a drop prunes every
// ancestor it empties so a dropped leaf leaves nothing that still reads as stated.
import { valueAt, withoutValueAt, withValueAt } from "@orb/kit/objects";
import { expect, test } from "@orb/testkit/node";

interface Priced {
  readonly pricing?: {
    readonly inputPerMTok?: number;
    readonly tiers?: readonly { readonly minPromptTokens: number; readonly inputPerMTok?: number }[];
  };
  readonly label?: string;
}

// A literal, not an annotated `Priced`, so the writers that take any record take it too.
const STEPPED = { pricing: { inputPerMTok: 1, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 3 }] }, label: "row" } satisfies Priced;

test("a chain reads a nested key and a list member, and a missing step reads nothing", () => {
  expect(valueAt(STEPPED, ["pricing", "inputPerMTok"])).toBe(1);
  expect(valueAt(STEPPED, ["pricing", "tiers", 0, "minPromptTokens"])).toBe(200_000);
  expect(valueAt(STEPPED, ["pricing", "tiers", 1, "minPromptTokens"])).toBeUndefined();
  expect(valueAt<Priced, readonly ["pricing", "inputPerMTok"]>(null, ["pricing", "inputPerMTok"])).toBeUndefined();
});

test("a read never reaches an inherited member", () => {
  const record: Readonly<Record<string, unknown>> = {};
  expect(valueAt(record, ["toString"])).toBeUndefined();
  expect(valueAt(record, ["hasOwnProperty"])).toBeUndefined();
  // The control: an own member of the same name is read.
  expect(valueAt<Readonly<Record<string, unknown>>, readonly ["toString"]>({ toString: "own" }, ["toString"])).toBe("own");
});

test("a write mints every record and list on its chain and leaves the original untouched", () => {
  const written = withValueAt({}, ["pricing", "tiers", 0, "minPromptTokens"], 100_000);
  expect(written).toEqual({ pricing: { tiers: [{ minPromptTokens: 100_000 }] } });
  const kept = withValueAt(STEPPED, ["pricing", "tiers", 0, "inputPerMTok"], 4);
  expect(kept).toEqual({ pricing: { inputPerMTok: 1, tiers: [{ minPromptTokens: 200_000, inputPerMTok: 4 }] }, label: "row" });
  expect(STEPPED.pricing.tiers[0]?.inputPerMTok).toBe(3);
});

test("a write through a __proto__ key lands as an own member and never on a prototype", () => {
  const written = withValueAt({}, ["__proto__", "polluted"], true);
  expect(Object.hasOwn(written, "__proto__")).toBe(true);
  expect(Object.getPrototypeOf(written)).toBe(Object.prototype);
  expect(Reflect.get({}, "polluted")).toBeUndefined();
  expect(valueAt<Readonly<Record<string, unknown>>, readonly ["__proto__"]>(written, ["__proto__"])).toEqual({ polluted: true });
});

test("a drop prunes every ancestor it empties and keeps every sibling", () => {
  expect(withoutValueAt(STEPPED, ["label"])).toEqual({ pricing: STEPPED.pricing });
  expect(withoutValueAt({ pricing: { inputPerMTok: 1 } }, ["pricing", "inputPerMTok"])).toEqual({});
  // Dropping a list member's only leaf drops the member, and the emptied list with it.
  expect(withoutValueAt({ pricing: { inputPerMTok: 1, tiers: [{ minPromptTokens: 5 }] } }, ["pricing", "tiers", 0, "minPromptTokens"])).toEqual({
    pricing: { inputPerMTok: 1 },
  });
  // The control: a member with a sibling leaf stays, without the dropped one.
  expect(withoutValueAt(STEPPED, ["pricing", "tiers", 0, "inputPerMTok"])).toEqual({
    pricing: { inputPerMTok: 1, tiers: [{ minPromptTokens: 200_000 }] },
    label: "row",
  });
});

test("a drop that names nothing leaves the root as it was", () => {
  expect(withoutValueAt(STEPPED, ["pricing", "tiers", 4, "minPromptTokens"])).toEqual(STEPPED);
  expect(withoutValueAt(STEPPED, ["missing", "leaf"])).toEqual(STEPPED);
  expect(withoutValueAt(STEPPED, ["toString"])).toEqual(STEPPED);
});
