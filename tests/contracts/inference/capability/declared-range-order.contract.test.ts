// @subject packages/contracts/src/inference/capability/override.ts
// A range a connection declares runs low to high at the write door. An inverted pair would clamp every preset value to
// one end on every turn, so the write refuses it for each range leaf, at the top level and inside a route's entry. A
// stored row reads through the unrefined shape, so a row saved before the refusal still opens.
import { declaredCapabilitySchema, declaredCapabilityWriteSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const ORDERED = { min: 1, max: 10 };
const INVERTED = { min: 10, max: 1 };

const LEAVES = [
  { leaf: "a sampler range", at: (range: object): object => ({ generation: { sampling: { temperature: range } } }) },
  { leaf: "the output cap", at: (range: object): object => ({ generation: { output: { maxTokens: range } } }) },
  { leaf: "the thinking budget range", at: (range: object): object => ({ generation: { reasoning: { budgetRange: range } } }) },
  { leaf: "a sampler's suggested span", at: (range: object): object => ({ generation: { samplerSpellings: { temperature: { suggested: range } } } }) },
] as const;

const POSITIONS = [
  { position: "top level", wrap: (patch: object): object => patch },
  {
    position: "a route entry",
    wrap: (patch: object): object => ({ routes: [{ route: { wire: WIRE.openaiCompat, api: null, path: null }, capability: patch }] }),
  },
] as const;

test.for(LEAVES.flatMap((leaf) => POSITIONS.map((position) => ({ ...leaf, ...position }))))(
  "the write door refuses an inverted $leaf at $position and keeps the ordered one",
  ({ at, wrap }) => {
    const refused = declaredCapabilityWriteSchema.safeParse(wrap(at(INVERTED)));
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.message)).toEqual(["the minimum is above the maximum"]);
    expect(declaredCapabilityWriteSchema.safeParse(wrap(at(ORDERED))).success).toBe(true);
  },
);

test("a stored declaration with an inverted range still reads", () => {
  expect(declaredCapabilitySchema.safeParse({ generation: { sampling: { temperature: INVERTED } } }).success).toBe(true);
});
