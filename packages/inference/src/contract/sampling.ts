// The sampling plan: where each resolved sampler rides on one chat api. Only `plan/sampling.ts` builds a plan and spells
// it; a backend hands the plan and the turn's resolved values to that file's writer and emits what comes back.

import type { EndpointFeatures, SamplerKnob, SamplerSpellings, SamplingRangeKnob } from "@orb/contracts/inference";

// Which samplers the V4 call options carry: none, the set the V4 options model, that set with `topK`, which only some SDK
// transports spell from the option, `temperature` and `topP` alone (what `@ai-sdk/openai`'s Responses converter sends),
// or the set with `topK` and without the penalties and the seed (what `@ai-sdk/anthropic` sends).
const SAMPLER_OPTION_SETS = ["none", "standard", "standard-with-top-k", "temperature-top-p", "with-top-k-without-penalties"] as const;
export type SamplerOptionSet = (typeof SAMPLER_OPTION_SETS)[number];

/** The row's sampler spelling: its keys and aliases, its stage-order vocabulary, its envelope, and where its phrase ban
 *  rides. */
export type SamplerFeatures = Pick<
  EndpointFeatures,
  "samplerKeys" | "samplerAliases" | "samplerOrderSpelling" | "samplerEnvelope" | "bannedStringsSpelling" | "antislop"
>;

// The samplers a request body carries under the row's own spelling, beside the stage order and the antislop fields.
interface SamplerBody {
  readonly knobs: readonly SamplerKnob[];
  readonly features: SamplerFeatures;
}

/** A sampler the route withholds beside another one the turn states. */
interface SamplerInterlock {
  readonly withheld: SamplerKnob;
  readonly beside: SamplerKnob;
}

/** How the route's server spells each knob's values, and the value it runs each knob at when a request leaves it unset,
 *  where something states that default: what turns a preset's one meaning into the server's own value. */
export interface SamplerValueSpelling {
  readonly spellings: SamplerSpellings;
  readonly defaults: Readonly<Partial<Record<SamplingRangeKnob, number>>>;
}

/** Where a turn's samplers ride: the option set, and either the row's body spelling or, on an api with no body field for
 *  a sampler, why each stated sampler the options do not carry is named in a drop warning instead. `unsent` names the
 *  samplers the route's SDK sends nothing for on this model (`generation.unsentSamplers`), which ride nowhere and are
 *  named in a drop warning whichever carriage the route has. `values` is how the server spells what rides. */
export type SamplingPlan = {
  readonly options: SamplerOptionSet;
  readonly unsent?: readonly SamplerKnob[];
  /** Samplers the route's SDK drops when another is stated beside them: `withheld` never rides beside `beside`, and a
   *  drop warning names it. */
  readonly interlocks?: readonly SamplerInterlock[];
  readonly values?: SamplerValueSpelling;
} & (
  | { readonly body: SamplerBody; readonly dropped?: never }
  /** A route with no body field for most samplers: the envelope it states may still carry some (`body`), and every other
   *  stated sampler outside the options is dropped with this reason. */
  | { readonly body?: SamplerBody | undefined; readonly dropped: string }
);
