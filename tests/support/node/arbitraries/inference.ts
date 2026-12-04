// Property-test inputs for the `@orb/inference` shapes this repository generates, reached through
// `@orb/testkit/node/arbitraries`. A suite imports the arbitrary; it never hand-rolls a generator.
//
// This module is the registration the plan's test plan names: the record's properties cannot silently skip the package
// if the module exists before they do. What it draws today is the one shape those properties need and the tree already
// owns — a generation capability VALUE, the input to `valuesOf(factsOf(v))` and to the explain walk. Every draw is a
// shape `generationCapabilitySchema` accepts, because a generator that emits an invalid value would make a round-trip
// property vacuous rather than true.
import type { GenerationCapability } from "@orb/contracts/inference";
import { GENERATION_FLOOR, GENERATION_INPUT_MODALITIES, modalitySchema, REASONING_MODES, TURNS_FLOOR } from "@orb/contracts/inference";
import fc from "fast-check";

/** A window a route could state: small enough to stay a domain value, never zero or negative. */
const windowTokens = fc.integer({ min: 1024, max: 2_000_000 });
/** An output cap, emitted as a min/max pair with `min` never above `max`. The schema does not refuse an inverted range,
 *  and an inverted range is no capability (a slider and a clamp have nothing to read), so the generator never draws one. */
const outputCap = fc.tuple(fc.integer({ min: 1, max: 4096 }), fc.integer({ min: 4096, max: 128_000 })).map(([min, max]) => ({ min, max }));
/** A non-empty subset, order preserved from the declared tuple: a capability's modalities are a set, not a list. */
function subsetOf<Member extends string>(members: readonly Member[]): fc.Arbitrary<readonly Member[]> {
  return fc
    .subarray([...members])
    .filter((picked) => picked.length > 0)
    .map((picked) => members.filter((member) => picked.includes(member)));
}
/** A stated sampling set: a RANGE half (`{min, max}`, never a bare number) and a FLAG half (a boolean, because a seed
 *  or a phrase ban is not a value to clamp). `sampling` replaces whole, so one knob is as legal as all of them. */
const range = fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 1, max: 2, noNaN: true })).map(([min, max]) => ({ min, max }));
const sampling = fc.record({ temperature: range, topP: range, seed: fc.boolean() }, { requiredKeys: [] });
/** A truncated history's own leaf: a mid-conversation system row is a route statement, not a caller choice. */
const turns = fc.record({ midConversationSystem: fc.boolean() }, { requiredKeys: [] }).map((stated) => ({ ...TURNS_FLOOR, ...stated }));
const reasoning = fc.constantFrom(...REASONING_MODES).map((mode) => ({ mode, enabled: mode !== "none" }));

/** A generation capability a route could state: the floor's required members, with the leaves a property varies. */
export const generationCapabilities: fc.Arbitrary<GenerationCapability> = fc
  .record(
    {
      context: windowTokens.map((window) => ({ window })),
      outputCap,
      input: subsetOf(GENERATION_INPUT_MODALITIES).map((input) => [...input]),
      // `file` and `vector` are real modalities a route may state; the schema's own list is the one home for them.
      modalities: subsetOf(modalitySchema.options).map((modalities) => [...modalities]),
      sampling,
      turns,
      reasoning,
    },
    { requiredKeys: ["context", "outputCap", "input", "modalities"] },
  )
  .map((drawn) => ({
    ...GENERATION_FLOOR,
    context: drawn.context,
    output: { ...GENERATION_FLOOR.output, maxTokens: drawn.outputCap, modalities: drawn.modalities },
    input: drawn.input,
    sampling: drawn.sampling ?? GENERATION_FLOOR.sampling,
    turns: drawn.turns ?? TURNS_FLOOR,
    reasoning: drawn.reasoning ?? GENERATION_FLOOR.reasoning,
  }));
