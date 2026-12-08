// Who owns a request body key on a connection, the one home both a declared server parameter and a knob's "sent as" name
// are checked against: the wire (`isBeltOwnedBodyKey`), the planner (a field it computes from the preset or the turn), a
// preset knob under any spelling a server takes it by or under the name this connection sends it as, or a declared
// parameter. A parameter and a sent-as name are never overrides, so each is refused on a key another owner holds; the
// user's custom body (`extras`, `includeBody`) stays the one place that may override a computed field. Names compare
// with case, `-` and `_` ignored: `min-p`, `min_p` and `MinP` are one name.

import type { SamplerKnob } from "./capability/generation.ts";
import { SAMPLER_KNOBS } from "./capability/generation.ts";
import type { DeclaredCapability } from "./capability/override.ts";
import { ANTISLOP_FIELDS, DEFAULT_SAMPLER_KEYS, isBeltOwnedBodyKey, OUTPUT_CAP_FIELDS, REASONING_BUDGET_FIELDS, SAMPLER_ORDER_TOKENS } from "./features.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";
import { PARALLEL_TOOL_CALLS_FIELD } from "./server-fact.ts";

/** The chat body keys the planner writes from the preset, the turn or the route: the output cap, tools and their
 *  choice, the structured format, reasoning, logprobs, word bias and the sampler order. */
export const PLANNED_BODY_KEYS = [
  ...OUTPUT_CAP_FIELDS,
  ...REASONING_BUDGET_FIELDS,
  "tools",
  "tool_choice",
  PARALLEL_TOOL_CALLS_FIELD,
  "response_format",
  "reasoning_effort",
  "chat_template_kwargs",
  "logprobs",
  "top_logprobs",
  "logit_bias",
] as const;
export type PlannedBodyKey = (typeof PLANNED_BODY_KEYS)[number];

/** A preset knob a request field can be: a sampler, or one of the antislop proxy's two. */
export type ModelledKnob = SamplerKnob | "slopList" | "slopStrength";

/** The name two spellings of one field share. */
export function modelledKeyName(key: string): string {
  return key.toLowerCase().replaceAll(/[-_]/g, "");
}

/** The keys a built-in row takes `knob` under beside the shared spelling: its route's own key and its aliases. */
function rowSpellings(knob: SamplerKnob): string[] {
  return BUILTIN_PROVIDERS.flatMap((row) =>
    row.routes.flatMap(({ features }) => [features?.samplerKeys?.[knob], ...(features?.samplerAliases?.[knob] ?? [])].filter((key) => key !== undefined)),
  );
}

const SPELLINGS: readonly (readonly [string, ModelledKnob])[] = [
  ...SAMPLER_KNOBS.flatMap((knob): (readonly [string, ModelledKnob])[] =>
    [DEFAULT_SAMPLER_KEYS[knob], knob, ...rowSpellings(knob)].map((key) => [key, knob] as const),
  ),
  [ANTISLOP_FIELDS.slopList, "slopList"],
  [ANTISLOP_FIELDS.slopStrength, "slopStrength"],
];

const MODELLED_KNOBS: ReadonlyMap<string, ModelledKnob> = new Map(SPELLINGS.map(([key, knob]) => [modelledKeyName(key), knob]));

/** The preset knob `bodyKey` is a spelling of on any server the app knows, or `undefined` for a field no knob models. */
export function modelledKnobOf(bodyKey: string): ModelledKnob | undefined {
  return MODELLED_KNOBS.get(modelledKeyName(bodyKey));
}

const PLANNED_NAMES: ReadonlySet<string> = new Set(
  [...PLANNED_BODY_KEYS, ...Object.values(SAMPLER_ORDER_TOKENS).map((spelling) => spelling.key)].map(modelledKeyName),
);

/** Who holds a body key: the wire, the planner, a preset knob, or a parameter the connection declares. */
export type BodyKeyOwner =
  | { readonly kind: "wire" }
  | { readonly kind: "planner" }
  | { readonly kind: "knob"; readonly knob: ModelledKnob }
  | { readonly kind: "param" };

/** The keys this connection sends each knob under, past the spellings every server shares. */
function renamedKnobOf(name: string, declared: DeclaredCapability | null | undefined, except: SamplerKnob | undefined): SamplerKnob | undefined {
  for (const { features } of declared?.routes ?? []) {
    const renamed = SAMPLER_KNOBS.find(
      (knob) =>
        knob !== except &&
        [features?.samplerKeys?.[knob], ...(features?.samplerAliases?.[knob] ?? [])].some((key) => key !== undefined && modelledKeyName(key) === name),
    );
    if (renamed !== undefined) {
      return renamed;
    }
  }
  return undefined;
}

function ownerOf(key: string, declared: DeclaredCapability | null | undefined, except: SamplerKnob | undefined): BodyKeyOwner | undefined {
  const name = modelledKeyName(key);
  if (isBeltOwnedBodyKey(key)) {
    return { kind: "wire" };
  }
  if (PLANNED_NAMES.has(name)) {
    return { kind: "planner" };
  }
  const knob = renamedKnobOf(name, declared, except) ?? modelledKnobOf(key);
  return knob === undefined || knob === except ? undefined : { kind: "knob", knob };
}

/** Who already holds `key`, which a parameter `declared` states would send: `undefined` where it is free. */
export function paramKeyOwner(key: string, declared: DeclaredCapability | null | undefined): BodyKeyOwner | undefined {
  return ownerOf(key, declared, undefined);
}

/** Who other than `knob` already holds `key`, a name `knob` would be sent as on the connection `declared` states. */
export function samplerKeyOwner(knob: SamplerKnob, key: string, declared: DeclaredCapability | null | undefined): BodyKeyOwner | undefined {
  const owner = ownerOf(key, declared, knob);
  if (owner !== undefined) {
    return owner;
  }
  const name = modelledKeyName(key);
  return declared?.params?.some((param) => modelledKeyName(param.key) === name) === true ? { kind: "param" } : undefined;
}
