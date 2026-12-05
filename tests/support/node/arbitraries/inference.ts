// Property-test inputs for the `@orb/inference` shapes this repository generates, reached through
// `@orb/testkit/node/arbitraries`. A suite imports the arbitrary; it never hand-rolls a generator.
//
// This module is the registration the plan's test plan names: the record's properties cannot silently skip the package
// if the module exists before they do. It draws two shapes. A generation capability VALUE, the input to
// `valuesOf(restate(floor, source, v))` and to the explain walk: every draw is a shape `generationCapabilitySchema` accepts, because a
// generator that emits an invalid value would make a round-trip property vacuous rather than true. And a MODEL drawn as
// its parts, with every spelling of it and its canonical key built from those parts: the expected key is assembled
// here, never computed by the fold under test.
import type { GenerationCapability } from "@orb/contracts/inference";
import {
  ESTIMABLE_TURNS,
  GENERATION_FLOOR,
  GENERATION_INPUT_MODALITIES,
  modalitySchema,
  REASONING_MODES,
  STRUCTURED_SHAPES,
  TURNS_FLOOR,
} from "@orb/contracts/inference";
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

/** How a drawn limit was reached: stated by a source, a guess, or the user's own declaration. The two marks on one limit
 *  exclude each other, because a declared figure the user marked a guess reads as a guess. */
const limitStanding = fc.constantFrom("stated", "estimated", "declared");
const toolsBlock = fc.record({ parallel: fc.boolean(), requiredChoice: fc.boolean(), silencesProse: fc.boolean() }, { requiredKeys: ["parallel"] });

/** A generation capability with its marks, the shape a resolve hands every consumer: each limit stated, guessed or
 *  declared, an input cap stated or derived from the pair, a subset of the input members and of the estimable turn
 *  cells marked as guesses, and the optional blocks present or absent. Every mark is drawn consistent with the value it
 *  marks, so the draw is a value the record can hold. */
export const markedGenerationCapabilities: fc.Arbitrary<GenerationCapability> = fc
  .record({
    base: generationCapabilities,
    window: limitStanding,
    cap: limitStanding,
    inputCap: fc.constantFrom("none", "stated", "derived"),
    guessedInput: fc.boolean(),
    guessedTurns: fc.subarray([...ESTIMABLE_TURNS]),
    tools: fc.option(toolsBlock, { nil: undefined }),
    structured: fc.option(fc.subarray([...STRUCTURED_SHAPES], { minLength: 1 }), { nil: undefined }),
  })
  .map(({ base, window, cap, inputCap, guessedInput, guessedTurns, tools, structured }) => {
    const maxInputTokens = Math.max(1, base.context.window - base.output.maxTokens.max);
    return {
      ...base,
      context: {
        ...base.context,
        ...(window === "estimated" ? { windowEstimated: true } : {}),
        ...(window === "declared" ? { windowDeclared: true } : {}),
        ...(inputCap === "none" ? {} : { maxInputTokens }),
        ...(inputCap === "derived" ? { inputDerived: true } : {}),
      },
      output: {
        ...base.output,
        ...(cap === "estimated" ? { maxTokensEstimated: true } : {}),
        ...(cap === "declared" ? { maxTokensDeclared: true } : {}),
        ...(structured === undefined ? {} : { structured: [...structured] }),
      },
      ...(guessedInput ? { modalitiesEstimated: [...base.input] } : {}),
      ...(guessedTurns.length === 0 ? {} : { turnsEstimated: guessedTurns }),
      ...(tools === undefined ? {} : { tools }),
    };
  });

/** How one spelling of a drawn model writes its version and its date, so a property can show its sample reached
 *  each form. */
export interface ModelSpellingForm {
  readonly version: "dotted" | "dashed";
  readonly date: "none" | "iso" | "compact" | "at";
  readonly latest: boolean;
}

/** One drawn model: the key every spelling of it must fold to, and the spellings. */
export interface ModelSpellings {
  readonly key: string;
  readonly spellings: readonly { readonly id: string; readonly form: ModelSpellingForm }[];
}

// Letter-only stems and tails: a digit segment beside the version would be a second version pair, which the fold reads
// by its own rule and a property about ONE model's spellings must not draw.
const modelPrefix = fc.constantFrom("", "openai/", "anthropic/", "meta-llama/", "acme/");
const modelStem = fc.constantFrom("gpt", "claude-opus", "claude-sonnet", "gemini", "llama", "mistral-medium", "seed", "solar-mini");
const modelTail = fc.constantFrom("", "-mini", "-turbo", "-flash-lite", "-instruct", "-8b", "-70b-instruct", "-4k");
const modelVariant = fc.constantFrom("", ":batch", ":thinking");
const calendarDate = fc.record({ year: fc.integer({ min: 2020, max: 2099 }), month: fc.integer({ min: 1, max: 12 }), day: fc.integer({ min: 1, max: 28 }) });
const DATE_FORMS = ["none", "iso", "compact", "at"] as const;

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function dateSuffix(form: ModelSpellingForm["date"], date: { readonly year: number; readonly month: number; readonly day: number }): string {
  const compact = `${date.year}${twoDigits(date.month)}${twoDigits(date.day)}`;
  const spelled: Record<ModelSpellingForm["date"], string> = {
    none: "",
    iso: `-${date.year}-${twoDigits(date.month)}-${twoDigits(date.day)}`,
    compact: `-${compact}`,
    at: `@${compact}`,
  };
  return spelled[form];
}

interface ModelParts {
  readonly prefix: string;
  readonly stem: string;
  readonly major: number;
  readonly minor: number;
  readonly tail: string;
  readonly variant: string;
  readonly date: { readonly year: number; readonly month: number; readonly day: number };
}

const modelParts: fc.Arbitrary<ModelParts> = fc.record({
  prefix: modelPrefix,
  stem: modelStem,
  major: fc.integer({ min: 1, max: 9 }),
  minor: fc.integer({ min: 0, max: 9 }),
  tail: modelTail,
  variant: modelVariant,
  date: calendarDate,
});

/** Every spelling of one model: dotted or dashed version, no date or a date in each vendor's form, and Ollama's
 *  `:latest` tag on an id with no variant. The key is the dotted, undated, untagged spelling, assembled from the parts. */
function spellingsOf({ prefix, stem, major, minor, tail, variant, date }: ModelParts): ModelSpellings {
  const spellings = (["dotted", "dashed"] as const).flatMap((version) =>
    DATE_FORMS.flatMap((dateForm) =>
      [false, true]
        .filter((latest) => !latest || variant === "")
        .map((latest) => ({
          id: `${prefix}${stem}-${major}${version === "dotted" ? "." : "-"}${minor}${tail}${dateSuffix(dateForm, date)}${variant}${latest ? ":latest" : ""}`,
          form: { version, date: dateForm, latest },
        })),
    ),
  );
  return { key: `${prefix}${stem}-${major}.${minor}${tail}${variant}`, spellings };
}

/** A model and every spelling of it. */
export const modelSpellings: fc.Arbitrary<ModelSpellings> = modelParts.map(spellingsOf);

/** The servings and releases that share a model's name and are a different model: a free serving under either
 *  spelling, and a preview of the generation. */
export const DISTINCT_SUFFIXES = [":free", "-free", "-preview"] as const;

/** A model beside a different model that shares its name, each with every spelling. A `:free` serving replaces the
 *  variant; `-free` and `-preview` extend the name. */
export const distinctModels: fc.Arbitrary<{
  readonly model: ModelSpellings;
  readonly other: ModelSpellings;
  readonly suffix: (typeof DISTINCT_SUFFIXES)[number];
}> = fc.tuple(modelParts, fc.constantFrom(...DISTINCT_SUFFIXES)).map(([parts, suffix]) => ({
  model: spellingsOf(parts),
  other: spellingsOf(suffix === ":free" ? { ...parts, variant: suffix } : { ...parts, tail: `${parts.tail}${suffix}` }),
  suffix,
}));

// The fragments a model id is built from, the fold's own triggers among them, so a draw joins a date to a tag or a
// version to a size more often than random text would.
const ID_FRAGMENTS = [
  "gpt",
  "claude",
  "opus",
  "v3",
  "1",
  "4",
  "5",
  "0613",
  "8b",
  "4k",
  "8x7b",
  "2025",
  "08",
  "06",
  "20251101",
  "2025-08-06",
  "latest",
  "free",
  "preview",
  "batch",
] as const;
const ID_SEPARATORS = ["-", ".", ":", "@", "/"] as const;
// Whole suffixes the fold strips or keeps, stacked behind a spelling: one strip can uncover another (a date behind two
// tags, a date behind a date), which is where a fold that stops after one pass is not idempotent.
const STACKED_SUFFIXES = ["-2025-08-06", "-20251101", "@20251101", ":latest", ":batch", "-free", "-preview", "-4-5"] as const;

/** Any text a provider could call a model: a spelling of a drawn model with fold triggers stacked behind it, an id
 *  joined from fragments the fold reads, or free text in the characters ids carry. */
export const modelIdTexts: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(
      modelSpellings.chain((model) => fc.constantFrom(...model.spellings.map((spelling) => spelling.id))),
      fc.array(fc.constantFrom(...STACKED_SUFFIXES), { maxLength: 3 }),
    )
    .map(([id, suffixes]) => `${id}${suffixes.join("")}`),
  fc
    .tuple(fc.constantFrom(...ID_FRAGMENTS), fc.array(fc.tuple(fc.constantFrom(...ID_SEPARATORS), fc.constantFrom(...ID_FRAGMENTS)), { maxLength: 6 }))
    .map(([head, rest]) => `${head}${rest.map(([separator, fragment]) => `${separator}${fragment}`).join("")}`),
  fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9.:@/-]{0,40}$/u),
);

const PROSE_UNITS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", " ", "k", "l", "m", "n", "o", "p", ".", ","] as const;

/** Text from one of the estimate's two classes, or both: prose-like printable ASCII with spaces, or any code point
 *  (accented, CJK, emoji, control, a lone surrogate). A run of one class beside a run of the other is where a count
 *  that reads only part of the text drops. */
const promptText = (minLength: number): fc.Arbitrary<string> =>
  fc.oneof(
    fc.string({ unit: fc.constantFrom(...PROSE_UNITS), minLength, maxLength: 300, size: "max" }),
    fc.string({ unit: "binary", minLength, maxLength: 120, size: "max" }),
    fc.string({ unit: "binary-ascii", minLength, maxLength: 300, size: "max" }),
  );

/** A prompt and a longer prompt that starts with it, so an extension can split or join a surrogate pair or a word. */
export const promptExtensions: fc.Arbitrary<{ readonly prompt: string; readonly longer: string }> = fc
  .tuple(promptText(0), promptText(1))
  .map(([prompt, tail]) => ({ prompt, longer: `${prompt}${tail}` }));
