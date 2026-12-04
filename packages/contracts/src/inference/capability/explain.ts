// The resolver's OWN record for one connection task (`resolveExplain`): the final capability plus, per fact,
// every source that had a say IN THE ORDER IT WAS TRIED, the value that source left the fact at, and which
// one won. A consumer renders these attempts; it never re-derives a fact from the capability's marks, because
// a second derivation is how an explanation drifts from what a turn sends.
//
// The sources are the resolver's own stages, lowest first: the kind floor every model starts from, the four
// evidence tiers in fold order (curated → advertised → measured → declared — the reverse of `EVIDENCE_TIERS`,
// whose lowest rung wins last), the family floor OR-ed in, then the per-wire floors applied after synthesis.
// `catalog-miss` is an attempt with no value: the model list was consulted and carries no row for this model,
// so an estimate may be standing where a number was expected.

import type { ModelId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { z } from "zod";
import type { ChatApi } from "../apis.ts";
import { chatApiSchema } from "../apis.ts";
import { modelIdSchema } from "../model-schema.ts";
import { STRUCTURED_SHAPES } from "../structured-shape.ts";
import type { Task } from "../tasks.ts";
import { taskSchema } from "../tasks.ts";
import type { Capability } from "./capability.ts";
import { capabilitySchema } from "./capability.ts";
import { ESTIMABLE_TURNS, reasoningCapabilitySchema, samplingCapabilitySchema, toolsCapabilitySchema, turnsCapabilitySchema } from "./generation.ts";

/** The facts a generation connection explains. A kind with no generation facts answers an empty list. */
export const CAPABILITY_FACTS = ["window", "maxOutput", "samplers", "tools", "structured", "reasoning", "turns"] as const;
export type CapabilityFact = (typeof CAPABILITY_FACTS)[number];

/** Every stage that can decide a generation fact, in the order the resolver applies them. */
const FACT_SOURCES = [
  "kind-floor",
  "curated",
  "advertised",
  "measured",
  "declared",
  "family-floor",
  "endpoint-posture",
  "server-tool-choice",
  "trained-window",
  "served-window",
  "route",
] as const;
export type FactSource = (typeof FACT_SOURCES)[number];
const factSourceSchema = z.enum(FACT_SOURCES) satisfies z.ZodType<FactSource>;

const FACT_ATTEMPT_OUTCOMES = ["stated", "catalog-miss"] as const;
export type FactAttemptOutcome = (typeof FACT_ATTEMPT_OUTCOMES)[number];

/** One source's attempt: what it left the fact at (`null` when it stated nothing), and whether that is the
 *  value in effect. Exactly the last attempt of a fact wins. */
export interface FactAttempt<Value> {
  readonly source: FactSource;
  readonly outcome: FactAttemptOutcome;
  readonly value: Value | null;
  readonly won: boolean;
}

const attemptSchema = <Value>(value: z.ZodType<Value>): z.ZodType<FactAttempt<Value>> =>
  z.strictObject({
    source: factSourceSchema,
    outcome: z.enum(FACT_ATTEMPT_OUTCOMES),
    value: value.nullable(),
    won: z.boolean(),
  });

/** The window a turn's history fit runs at, with the marks the fold and the floors set on it. */
const windowFactValueSchema = z.strictObject({
  window: z.number().positive(),
  estimated: z.boolean(),
  declared: z.boolean(),
  /** The route sends the window per request (Ollama's `num_ctx`), so a preset may set it up to this maximum. */
  settableMax: z.number().positive().optional(),
  sendsWindow: z.boolean(),
});

/** The reply cap a turn sends, with the marks the fold and the floors set on it. */
const maxOutputFactValueSchema = z.strictObject({
  max: z.number().positive(),
  estimated: z.boolean(),
  declared: z.boolean(),
});

/** The turn cells a request is built from, and the cells still holding the fail-closed floor's guess. */
const turnsFactValueSchema = z.strictObject({
  ...turnsCapabilitySchema.shape,
  estimated: z.array(z.enum(ESTIMABLE_TURNS)).readonly(),
});

const explainedFactSchema = z.discriminatedUnion("fact", [
  z.strictObject({
    fact: z.literal("window"),
    attempts: z.array(attemptSchema(z.number())).readonly(),
    value: windowFactValueSchema,
  }),
  z.strictObject({
    fact: z.literal("maxOutput"),
    attempts: z.array(attemptSchema(z.number())).readonly(),
    value: maxOutputFactValueSchema,
  }),
  z.strictObject({
    fact: z.literal("samplers"),
    attempts: z.array(attemptSchema(samplingCapabilitySchema)).readonly(),
    value: samplingCapabilitySchema,
  }),
  z.strictObject({
    fact: z.literal("tools"),
    attempts: z.array(attemptSchema(toolsCapabilitySchema)).readonly(),
    value: toolsCapabilitySchema.nullable(),
  }),
  z.strictObject({
    fact: z.literal("structured"),
    attempts: z.array(attemptSchema(z.array(z.enum(STRUCTURED_SHAPES)).nullable())).readonly(),
    value: z.array(z.enum(STRUCTURED_SHAPES)).nullable(),
  }),
  z.strictObject({
    fact: z.literal("reasoning"),
    attempts: z.array(attemptSchema(reasoningCapabilitySchema)).readonly(),
    value: reasoningCapabilitySchema,
  }),
  z.strictObject({
    fact: z.literal("turns"),
    attempts: z.array(attemptSchema(turnsCapabilitySchema)).readonly(),
    value: turnsFactValueSchema,
  }),
]);
export type ExplainedFact = z.infer<typeof explainedFactSchema>;

/** What `resolveExplain` (and the connection page's read-only block) hands back: the task it answered for, the
 *  row's model and api, the same final capability a resolve returns, and the facts a generation turn reads. */
export interface CapabilityExplanation {
  readonly task: Task;
  readonly model: ModelId;
  readonly api: ChatApi | null;
  readonly capability: Capability;
  /** How a token count on THIS route is produced: `endpoint` when it answers a tokenize endpoint, `quad-chars` when
   *  the number is the advisory floor. Named here because the fit's numbers are otherwise indistinguishable — a
   *  guessed length and a measured one read the same in every surface that shows a total. */
  readonly countMechanism: TokenCountMechanism;
  readonly facts: readonly ExplainedFact[];
}

export const capabilityExplanationSchema = z.strictObject({
  task: taskSchema,
  model: modelIdSchema,
  api: chatApiSchema.nullable(),
  capability: capabilitySchema,
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  facts: z.array(explainedFactSchema).readonly(),
}) satisfies z.ZodType<CapabilityExplanation>;
