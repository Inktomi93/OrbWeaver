// The preset knobs a request body field belongs to: every spelling a server takes a modelled sampler under, read off the
// tables that spell them, so a parameter a connection declares cannot be a second control for a knob the preset already
// draws. Names compare with case, `-` and `_` ignored: `min-p`, `min_p` and `MinP` are one name.

import type { SamplerKnob } from "./capability/generation.ts";
import { SAMPLER_KNOBS } from "./capability/generation.ts";
import { ANTISLOP_FIELDS, DEFAULT_SAMPLER_KEYS } from "./features.ts";
import { BUILTIN_PROVIDERS } from "./providers.ts";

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
