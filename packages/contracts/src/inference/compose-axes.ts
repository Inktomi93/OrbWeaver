// The axes compose combines and what each one tells the wire: the closed tuples `@orb/inference`'s planners and conflict
// rows are typed against, and the wire shape of one axis on a route as the preset screen reads it. They live here, below
// the inference package, so the client can render an axis's answer and word its refusal through total records.

import { z } from "zod";
import { PREFIX_CACHE_ACTIONS } from "./cache-policy.ts";
import { CONFLICT_ROW_IDS } from "./uncomposable.ts";

/** The axes compose combines. The order is the fixed priority list: where two legal combinations differ, the one that
 *  keeps the earlier axis at its demanded candidate wins. */
export const COMPOSE_AXES = ["turns", "reasoning", "structured", "tools", "sampling", "cache"] as const;
export type ComposeAxis = (typeof COMPOSE_AXES)[number];

/** How a turn's trailing assistant row rides: no trailing row, one of the two stamped continuations, a wire that
 *  continues the row natively, a plain row the server continues as it is, the row sent as a plain message the model
 *  may or may not continue, or the continuation as asked on a route that cannot carry it (the `continue-uncarried` row
 *  gives that up). */
const TURN_TRAITS = [
  "closed",
  "continue-final-message",
  "prefix-flag",
  "native-prefill",
  "server-continued-row",
  "plain-trailing-row",
  "continue-uncarried",
] as const;
export type TurnTrait = (typeof TURN_TRAITS)[number];

/** What the wire is told about thinking: nothing, an explicit off, on, or on with a manual token budget. */
const REASONING_TRAITS = ["unsent", "off", "on", "manual-budget"] as const;
export type ReasoningTrait = (typeof REASONING_TRAITS)[number];

/** Which carrier the materialized structured plan uses for its payload; `none` for a turn with no payload. */
const STRUCTURED_TRAITS = ["none", "native", "forced-tool", "offered-tool"] as const;
export type StructuredTrait = (typeof STRUCTURED_TRAITS)[number];

/** The caller's tools: none, offered under a non-forcing choice, terminal declarations the turn states its result
 *  through, or offered under a forced choice. A route that cannot carry the tools withdraws an offered set and refuses
 *  the other two, because the turn cannot do without them. */
const TOOL_TRAITS = ["absent", "offered", "required", "forced"] as const;
export type ToolTrait = (typeof TOOL_TRAITS)[number];

/** Whether the resolved sampling states any knob. */
const SAMPLING_TRAITS = ["stock", "stated"] as const;
export type SamplingTrait = (typeof SAMPLING_TRAITS)[number];

/** The resolved prompt-cache action. */
export type CacheTrait = (typeof PREFIX_CACHE_ACTIONS)[number];

/** One trait per axis. A row's match and a combination's description are both keyed by this map. */
export interface AxisTraits {
  readonly turns: TurnTrait;
  readonly reasoning: ReasoningTrait;
  readonly structured: StructuredTrait;
  readonly tools: ToolTrait;
  readonly sampling: SamplingTrait;
  readonly cache: CacheTrait;
}

/** Each axis's trait vocabulary, so a new axis fails `tsc` until it names one. */
const AXIS_TRAITS = {
  turns: TURN_TRAITS,
  reasoning: REASONING_TRAITS,
  structured: STRUCTURED_TRAITS,
  tools: TOOL_TRAITS,
  sampling: SAMPLING_TRAITS,
  cache: PREFIX_CACHE_ACTIONS,
} as const satisfies { readonly [A in ComposeAxis]: readonly AxisTraits[A][] };

/** Whether a candidate is what the ask demanded or a fallback a conflict row may justify. */
const CANDIDATE_TAGS = ["demanded", "fallback"] as const;
export type CandidateTag = (typeof CANDIDATE_TAGS)[number];

/** Why an axis does not carry a preset's ask on a route: a conflict row the ask collided on, a planner that refused the
 *  axis outright, or a route with no chat api at all. */
const AXIS_REFUSAL_CODES = [...CONFLICT_ROW_IDS, "planner-refused", "no-chat-api"] as const;
export type AxisRefusalCode = (typeof AXIS_REFUSAL_CODES)[number];

/** One axis of a preset on a route, as the client reads it: `carried` with the candidate it took and the trait the wire
 *  is told; `refused` with the codes that name the cause; `blocked` where the turn did not compose for another axis's
 *  cause. The planner's own sentences are operator copy and never cross. */
export type AxisCarriage<A extends ComposeAxis> = CarriageOver<AxisTraits[A]>;

type CarriageOver<Trait extends string> =
  | { readonly status: "carried"; readonly tag: CandidateTag; readonly trait: Trait }
  | { readonly status: "refused"; readonly codes: readonly AxisRefusalCode[] }
  | { readonly status: "blocked" };

/** Every axis of a preset on the route a turn is addressed by, keyed by {@link COMPOSE_AXES}. */
export type AxesCarriage = { readonly [A in ComposeAxis]: AxisCarriage<A> };

/** One axis's wire schema over its own trait vocabulary. */
function axisCarriageSchema<const T extends readonly [string, ...string[]]>(traits: T): z.ZodType<CarriageOver<T[number]>> {
  return z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("carried"), tag: z.enum(CANDIDATE_TAGS), trait: z.enum(traits) }),
    z.strictObject({ status: z.literal("refused"), codes: z.array(z.enum(AXIS_REFUSAL_CODES)).readonly() }),
    z.strictObject({ status: z.literal("blocked") }),
  ]);
}

export const axesCarriageSchema: z.ZodType<AxesCarriage> = z.strictObject({
  turns: axisCarriageSchema(AXIS_TRAITS.turns),
  reasoning: axisCarriageSchema(AXIS_TRAITS.reasoning),
  structured: axisCarriageSchema(AXIS_TRAITS.structured),
  tools: axisCarriageSchema(AXIS_TRAITS.tools),
  sampling: axisCarriageSchema(AXIS_TRAITS.sampling),
  cache: axisCarriageSchema(AXIS_TRAITS.cache),
} satisfies { readonly [A in ComposeAxis]: z.ZodType<AxisCarriage<A>> });
