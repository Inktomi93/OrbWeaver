// `planSampling` — the sampling axis: where each resolved sampler rides on one route, and the one writer that spells
// a plan. The knob stage beneath it (`plan/request.ts`, and `resolve/effective-knobs.ts` for the readout) decides which
// samplers the turn sends and at what value; this file decides only where each one goes and under which name. The
// carriage is a total table over the route's `features.samplerCarriage`, so two servers on one api that carry samplers
// differently each get their own plan. A sampler envelope the route states rides on every carriage. A sampler a route
// carries nowhere is named in a drop warning, never sent and never silently lost (D41). An option set holds only the
// samplers its runner's AI SDK provider sends, so the route selector never ranks a route as carrying one it drops.
//
// The writer runs after the backend's tokenizer has turned a word-keyed bias into ids, so it reads the turn's values
// at send time while the plan, fixed at compose time, holds every decision.

import type { AdjustedKnob } from "@orb/contracts/chat";
import { ADJUSTED_KNOBS } from "@orb/contracts/chat";
import type {
  EndpointFeatures,
  GenerationCapability,
  SamplerCarriage,
  SamplerKnob,
  SamplerSpecialMeaning,
  SamplerSpelling,
  SamplerStage,
  SamplingRangeKnob,
  SamplingTrait,
} from "@orb/contracts/inference";
import {
  ANTISLOP_FIELDS,
  BODY_SAMPLER_KNOBS,
  DEFAULT_SAMPLER_KEYS,
  SAMPLER_ENVELOPE_SPELLINGS,
  SAMPLER_KNOBS,
  SAMPLER_MEANINGS,
  SAMPLER_ORDER_TOKENS,
  SAMPLER_SPECIAL_MEANINGS,
  SAMPLING_RANGE_KNOBS,
  WARNING_CODE,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { pickKeys } from "@orb/kit/objects";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { Candidates } from "../contract/compose.ts";
import type { ResolvedSampling } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { SamplerFeatures, SamplerOptionSet, SamplerValueSpelling, SamplingPlan } from "../contract/sampling.ts";

const TOP_K: SamplerKnob = "topK";
const LOGIT_BIAS_BAN: NonNullable<EndpointFeatures["bannedStringsSpelling"]> = "logit-bias-ban";

function ridesBody(knob: SamplerKnob): boolean {
  return BODY_SAMPLER_KNOBS.some((body) => body === knob);
}

// The samplers the V4 call options model.
const STANDARD_OPTION_KNOBS: readonly SamplerKnob[] = SAMPLER_KNOBS.filter((knob) => !ridesBody(knob));

// The samplers the `@ai-sdk/openai` Responses converter warns off and drops, which a Responses server may still take in
// the body.
const RESPONSES_BODY_KNOBS = ["topK", "frequencyPenalty", "presencePenalty", "stop"] as const satisfies readonly SamplerKnob[];

// The modelled samplers the `@ai-sdk/anthropic` Messages converter warns off and drops; the Messages API takes none of
// them (docs/law/anthropic-api-surface.md, Request fields).
const MESSAGES_DROPPED_KNOBS = ["frequencyPenalty", "presencePenalty", "seed"] as const satisfies readonly SamplerKnob[];

// The samplers each option set carries: the ones its runner's AI SDK provider sends, never one it warns off.
const OPTION_KNOBS: { readonly [S in SamplerOptionSet]: readonly SamplerKnob[] } = {
  none: [],
  standard: STANDARD_OPTION_KNOBS,
  "standard-with-top-k": [...STANDARD_OPTION_KNOBS, TOP_K],
  "temperature-top-p": ["temperature", "topP"],
  "with-top-k-without-penalties": [...STANDARD_OPTION_KNOBS, TOP_K].filter((knob) => !MESSAGES_DROPPED_KNOBS.some((dropped) => dropped === knob)),
};

function samplerFeaturesOf(features: EndpointFeatures): SamplerFeatures {
  const { samplerKeys, samplerAliases, samplerOrderSpelling, samplerEnvelope, bannedStringsSpelling, antislop } = features;
  return { samplerKeys, samplerAliases, samplerOrderSpelling, samplerEnvelope, bannedStringsSpelling, antislop };
}

const UNCARRIED = "this route carries no such sampler field";
const UNSENT = "this route's SDK sends no such sampler for this model";

// An options-only carriage: the envelope the route states still rides the body, and every other sampler outside the
// options is dropped.
function optionsOnly(options: SamplerOptionSet, connection: SampledRoute): SamplingPlan {
  const envelope = connection.features.samplerEnvelope;
  if (envelope === undefined) {
    return { options, dropped: UNCARRIED };
  }
  return { options, body: { knobs: SAMPLER_ENVELOPE_SPELLINGS[envelope].knobs, features: samplerFeaturesOf(connection.features) }, dropped: UNCARRIED };
}

// The route facts the carriage reads.
type SampledRoute = Pick<Resolved, "features" | "capability">;

// Where each carriage puts a sampler. A total table, so a new carriage fails `tsc` until it states one.
// `@ai-sdk/openai-compatible` and `@ai-sdk/openai` drop a V4 `topK` with an `unsupported` warning, so on a body
// carriage it rides the body. The Responses body carries `temperature` and `top_p`, and the SDK warns each other
// modelled option off the body itself, so a Responses server that takes `top_k` and the penalties gets them in the body.
const CARRIAGE: { readonly [C in SamplerCarriage]: (connection: SampledRoute) => SamplingPlan } = {
  body: (connection) => ({ options: "standard", body: { knobs: BODY_SAMPLER_KNOBS, features: samplerFeaturesOf(connection.features) } }),
  options: (connection) => optionsOnly("standard", connection),
  "options-with-top-k": (connection) => optionsOnly("standard-with-top-k", connection),
  "options-temperature-top-p": (connection) => optionsOnly("temperature-top-p", connection),
  "options-with-top-k-without-penalties": (connection) => optionsOnly("with-top-k-without-penalties", connection),
  "options-with-top-k-without-penalties-exclusive-top-p": (connection) => ({
    ...optionsOnly("with-top-k-without-penalties", connection),
    interlocks: [{ withheld: "topP", beside: "temperature" }],
  }),
  "options-with-body-penalties": (connection) => {
    const envelope = connection.features.samplerEnvelope;
    const enveloped = envelope === undefined ? [] : SAMPLER_ENVELOPE_SPELLINGS[envelope].knobs;
    return {
      options: "temperature-top-p",
      body: { knobs: [...RESPONSES_BODY_KNOBS, ...enveloped], features: samplerFeaturesOf(connection.features) },
      dropped: UNCARRIED,
    };
  },
  none: (connection) => optionsOnly("none", connection),
};

/** The sampling candidates on this route: one, because no other axis can make a sampler give way. Its trait says
 *  whether the turn states any sampler. */
export function planSampling(connection: SampledRoute, sampling: ResolvedSampling): Candidates<SamplingPlan, SamplingTrait> {
  const stated = Object.values(sampling).some((value) => value !== undefined);
  const carried = CARRIAGE[connection.features.samplerCarriage](connection);
  const generation = connection.capability.kind === "generation" ? connection.capability.generation : undefined;
  const unsent = generation?.unsentSamplers;
  const withUnsent = unsent === undefined || unsent.length === 0 ? carried : { ...carried, unsent };
  const option = generation === undefined ? withUnsent : { ...withUnsent, values: valueSpellingOf(generation) };
  return [{ tag: "demanded", option, trait: stated ? "stated" : "stock", warnings: [] }];
}

// The server's value spelling on a generation route. The default it runs a knob at is the one the route sends for it,
// else the one the server advertises: the route's own value replaces the server's.
function valueSpellingOf(generation: Pick<GenerationCapability, "samplerSpellings" | "samplingDefaults" | "routeSamplingDefaults">): SamplerValueSpelling {
  return { spellings: generation.samplerSpellings ?? {}, defaults: { ...generation.samplingDefaults, ...generation.routeSamplingDefaults } };
}

/** Whether `route`'s own sampling plan sends `knob`, whatever the turn states: the carriage {@link planSampling} builds
 *  for it, read through {@link knobRides}. */
export function routeSendsKnob(route: SampledRoute, knob: SamplerKnob): boolean {
  return planSampling(route, {}).some((candidate) => knobRides(candidate.option, knob));
}

/** Whether `plan` sends `knob`: the writer's own test ({@link spellSampling}), an option the set carries or a body knob,
 *  and never a knob the model is sent none of. The envelope writes only body knobs, so it adds none. */
export function knobRides(plan: SamplingPlan, knob: SamplerKnob): boolean {
  return plan.unsent?.includes(knob) !== true && (OPTION_KNOBS[plan.options].includes(knob) || plan.body?.knobs.includes(knob) === true);
}

// The key the row spells `knob` under: its own, else the default vocabulary's.
function samplerKeyOf(features: Pick<SamplerFeatures, "samplerKeys">, knob: SamplerKnob): string {
  return features.samplerKeys?.[knob] ?? DEFAULT_SAMPLER_KEYS[knob];
}

/** Every key the row spells `knob` under at the body's top level: its own key, then its aliases. The row's own key is
 *  always there, so the list is never empty. */
export function samplerKeysOf(features: Pick<SamplerFeatures, "samplerKeys" | "samplerAliases">, knob: SamplerKnob): readonly [string, ...string[]] {
  return [samplerKeyOf(features, knob), ...(features.samplerAliases?.[knob] ?? [])];
}

/** The knob a top-level body key carries on this row, or `undefined` when the key is no sampler's. */
export function samplerKnobOfKey(features: Pick<SamplerFeatures, "samplerKeys" | "samplerAliases">, key: string): SamplerKnob | undefined {
  return SAMPLER_KNOBS.find((knob) => samplerKeysOf(features, knob).includes(key));
}

/** Every body key a sampler can ride under on this row: what a translating route (Ollama's `/api/chat`, which takes them
 *  all in `options`) moves out of the OpenAI body. */
export function samplerBodyKeys(features: EndpointFeatures): ReadonlySet<string> {
  const order = features.samplerOrderSpelling === undefined ? [] : [SAMPLER_ORDER_TOKENS[features.samplerOrderSpelling].key];
  return new Set([...SAMPLER_KNOBS.flatMap((knob) => samplerKeysOf(features, knob)), ...order]);
}

// ── the server's spelling of a value ───────────────────────────────────────────────────────────────────────────

// The special meaning a preset value holds for `knob`, if it holds one.
function specialMeaningOf(knob: SamplerKnob, value: number): SamplerSpecialMeaning | undefined {
  const special = SAMPLER_MEANINGS[knob].special;
  return SAMPLER_SPECIAL_MEANINGS.find((meaning) => special?.[meaning] === value);
}

// What one preset value becomes on this server: its own spelling, nothing where the server runs the knob off already, or
// the meaning it cannot ride under where the server states no spelling for it.
type SpelledValue = { readonly value: number } | { readonly omit: true } | { readonly unspelled: UnspelledMeaning };

const OFF_MEANING = "off";
// The meaning a value has no spelling for: a special meaning, or the off of a knob whose default is not known to be off.
type UnspelledMeaning = SamplerSpecialMeaning | typeof OFF_MEANING;

// Off is the user asking for the knob to do nothing, not a value to clamp. A default the connection or the server states
// outranks the row's `defaultOff` flag, which only says what a stock launch runs: a server that runs the knob at its
// off already is left alone, one that runs it on is sent its off. Where the server states no off, the field is left out
// and its own default runs, and the turn says so unless that default is known to be off.
function spellOff(spelling: SamplerSpelling | undefined, off: number, serverDefault: number | undefined): SpelledValue {
  const own = spelling?.off;
  const runsOff = serverDefault === undefined ? spelling?.defaultOff === true : serverDefault === (own ?? off);
  if (runsOff) {
    return { omit: true };
  }
  return own === undefined ? { unspelled: OFF_MEANING } : { value: own };
}

function spellNumber(knob: SamplingRangeKnob, value: number, values: SamplerValueSpelling): SpelledValue {
  const spelling = values.spellings[knob];
  const { off } = SAMPLER_MEANINGS[knob];
  if (off !== undefined && value === off) {
    return spellOff(spelling, off, values.defaults[knob]);
  }
  const meaning = specialMeaningOf(knob, value);
  if (meaning === undefined) {
    return { value: value * (spelling?.scale ?? 1) };
  }
  const own = spelling?.special?.[meaning];
  return own === undefined ? { unspelled: meaning } : { value: own };
}

function unspelledReason(meaning: UnspelledMeaning): string {
  return meaning === OFF_MEANING ? "this server has no spelling for off, so its own default runs" : `this server has no spelling for ${meaning}`;
}

// The resolved samplers as a writable copy: each field keeps its own type, so a knob written a value of another type fails `tsc`.
type MutableSampling = { -readonly [K in keyof ResolvedSampling]: ResolvedSampling[K] };

// The turn's samplers in the server's own spelling (`SAMPLER_MEANINGS` into `samplerSpellings`): an off the
// server already runs is left out; an off or special value takes the server's spelling; a value on the scale takes its
// unit; and an off or special meaning the server states no spelling for is named in a drop warning. An off warns only
// for a knob the plan sends (`rides`): an off for one the route sends nowhere loses nothing, and the route's own drop
// warning already names it.
function spellValues(
  sampling: ResolvedSampling,
  values: SamplerValueSpelling | undefined,
  rides: (knob: SamplerKnob) => boolean,
  warnings: ScrubbedWarning[],
): ResolvedSampling {
  if (values === undefined) {
    return sampling;
  }
  const spelled: MutableSampling = { ...sampling };
  for (const knob of SAMPLING_RANGE_KNOBS) {
    const value = sampling[knob];
    if (value === undefined) {
      continue;
    }
    const result = spellNumber(knob, value, values);
    spelled[knob] = "value" in result ? result.value : undefined;
    if ("unspelled" in result && (result.unspelled !== OFF_MEANING || rides(knob))) {
      warnings.push(droppedWarning(knob, unspelledReason(result.unspelled)));
    }
  }
  return spelled;
}

// A list knob's value in the format the server takes it in, where the knob's meaning allows that format.
function wireValue(knob: SamplerKnob, value: unknown, values: SamplerValueSpelling | undefined): unknown {
  const format = values?.spellings[knob]?.format;
  return format === "json-string" && SAMPLER_MEANINGS[knob].formats?.includes(format) === true ? JSON.stringify(value) : value;
}

// ── the writer ─────────────────────────────────────────────────────────────────────────────────────────────────

/** What the turn adds at send time: the samplers after the tokenizer resolved a word bias, whether the turn thinks, and
 *  the names a slop list must leave alone. */
export interface SamplingValues {
  readonly sampling: ResolvedSampling;
  readonly thinking: boolean;
  /** Absent on a turn that states no names to allow, so no slop list rides at all. */
  readonly slopAllowNames?: readonly string[] | undefined;
}

export interface SpelledSampling {
  /** The samplers the V4 call options carry, for the shared options builder. */
  readonly options: ResolvedSampling;
  /** The rest, keyed by this server's own body field names. */
  readonly body: Record<string, unknown>;
}

interface Spell {
  readonly sampling: ResolvedSampling;
  readonly features: SamplerFeatures;
  readonly spelling: SamplerValueSpelling | undefined;
  readonly knobs: ReadonlySet<SamplerKnob>;
  readonly warnings: ScrubbedWarning[];
  readonly values: SamplingValues;
}

// The order's tokens under its vocabulary's key. A stage the vocabulary cannot spell is a real drop, so it warns: the
// capability said the server orders it, the row disagrees.
function spellOrder(order: readonly SamplerStage[], vocabulary: SamplerFeatures["samplerOrderSpelling"], warnings: ScrubbedWarning[]): Record<string, unknown> {
  if (vocabulary === undefined) {
    warnings.push(droppedKnob("samplerOrder", ownText`samplerOrder ignored: this endpoint's row spells no sampler order`));
    return {};
  }
  const spelling = SAMPLER_ORDER_TOKENS[vocabulary];
  const unspelled = order.filter((stage) => spelling.tokens[stage] === null);
  if (unspelled.length > 0) {
    warnings.push({
      code: WARNING_CODE.samplingKnobDropped,
      knob: "samplerOrder",
      message: quotedText(`samplerOrder stages ${unspelled.join(", ")} ignored: this endpoint's row has no token for them`, NO_PROVIDER_SECRETS),
    });
  }
  const tokens = order.flatMap((stage) => {
    const token = spelling.tokens[stage];
    return token === null ? [] : [token];
  });
  return tokens.length > 0 ? { [spelling.key]: tokens } : {};
}

// The knobs the row's envelope carries, spelled inside it (`SAMPLER_ENVELOPE_SPELLINGS`), and which knobs those
// are, so the top level leaves them out. Every value is a number, a string or a flat list, the only shapes an envelope
// holds.
function spellEnvelope({ sampling, features, knobs, values, spelling: valueSpelling }: Spell): {
  readonly body: Record<string, unknown>;
  readonly carried: ReadonlySet<SamplerKnob>;
} {
  if (features.samplerEnvelope === undefined) {
    return { body: {}, carried: new Set<SamplerKnob>() };
  }
  const spelling = SAMPLER_ENVELOPE_SPELLINGS[features.samplerEnvelope];
  const carried = new Set<SamplerKnob>(spelling.knobs.filter((knob) => knobs.has(knob)));
  const envelope: Record<string, unknown> = {};
  for (const knob of carried) {
    const value = sampling[knob];
    if (value !== undefined) {
      envelope[DEFAULT_SAMPLER_KEYS[knob]] = wireValue(knob, value, valueSpelling);
    }
  }
  const bias = sampling.logitBias;
  if (bias !== undefined && knobs.has("logitBias")) {
    // Only id keys reach here (the backend's tokenizer turned each word into its ids), so every key reads as a number.
    const entries = Object.entries(bias);
    envelope[spelling.logitBias.ids] = entries.map(([id]) => Number(id));
    envelope[spelling.logitBias.values] = entries.map(([, value]) => value);
    carried.add("logitBias");
  }
  if (spelling.repetitionWindow && sampling.repetitionPenaltyRange !== undefined && knobs.has("repetitionPenaltyRange")) {
    envelope[DEFAULT_SAMPLER_KEYS.repetitionPenaltyRange] = sampling.repetitionPenaltyRange;
    carried.add("repetitionPenaltyRange");
    if (sampling.repetitionPenalty !== undefined && knobs.has("repetitionPenalty")) {
      envelope[DEFAULT_SAMPLER_KEYS.repetitionPenalty] = sampling.repetitionPenalty;
      carried.add("repetitionPenalty");
    }
  }
  if (values.thinking) {
    envelope[spelling.closeThinking] = true;
  }
  return { body: Object.keys(envelope).length > 0 ? { [spelling.key]: envelope } : {}, carried };
}

// An antislop proxy's top-level fields (`ANTISLOP_FIELDS`): the whole phrase list, and the slop list with the turn's
// names in its allow list, so the list never pushes down a name the turn uses. A turn that states no names sends no slop
// list: a stock list would push down the very names that turn's text uses.
function spellAntislop({ sampling, features, knobs, values }: Spell): Record<string, unknown> {
  if (features.antislop !== true) {
    return {};
  }
  const phrases = knobs.has("bannedStrings") ? sampling.bannedStrings : undefined;
  const names = values.slopAllowNames;
  const slop =
    sampling.slopList === undefined || names === undefined
      ? {}
      : {
          [ANTISLOP_FIELDS.slopList]: sampling.slopList,
          ...(sampling.slopStrength === undefined ? {} : { [ANTISLOP_FIELDS.slopStrength]: sampling.slopStrength }),
          [ANTISLOP_FIELDS.slopAllow]: names,
        };
  return { ...(phrases === undefined ? {} : { [ANTISLOP_FIELDS.bannedStrings]: phrases }), ...slop };
}

// The knobs left for the top level, each under the row's key and aliases; the phrase ban rides as `false` bias keys on
// a `logit-bias-ban` row.
function spellTopLevel({ sampling, features, knobs, spelling }: Spell, carried: ReadonlySet<SamplerKnob>): Record<string, unknown> {
  const biasKey = samplerKeyOf(features, "logitBias");
  const antislop = features.antislop === true;
  const bansAsBias = features.bannedStringsSpelling === LOGIT_BIAS_BAN && !antislop;
  // The proxy and the bias spelling take the phrases in their own field, so the row's phrase key stays off the body.
  const phrasesElsewhere = bansAsBias || antislop;
  const spelled: Record<string, unknown> = {};
  for (const knob of knobs) {
    const value = sampling[knob];
    if (value !== undefined && !carried.has(knob) && !(knob === "bannedStrings" && phrasesElsewhere)) {
      for (const key of samplerKeysOf(features, knob)) {
        spelled[key] = wireValue(knob, value, spelling);
      }
    }
  }
  if (bansAsBias && sampling.bannedStrings !== undefined && knobs.has("bannedStrings")) {
    // `false` is the server's hard ban on every token of the key, so only one-token phrases reach here (the backend's
    // `resolveBannedPhrases`); the user's own bias keeps its entries, and a phrase it also biases is banned.
    const existing = spelled[biasKey];
    const bias: Record<string, unknown> = isPlainObject(existing) ? existing : {};
    spelled[biasKey] = { ...bias, ...Object.fromEntries(sampling.bannedStrings.map((phrase) => [phrase, false])) };
  }
  return spelled;
}

// The named knobs present on `sampling`, spelled where the row takes them, plus the stage order when it rides.
function spellBody(spell: Spell): Record<string, unknown> {
  const envelope = spellEnvelope(spell);
  const body = { ...spellTopLevel(spell, envelope.carried), ...envelope.body, ...spellAntislop(spell) };
  const order = spell.sampling.samplerOrder;
  return order === undefined ? body : { ...body, ...spellOrder(order, spell.features.samplerOrderSpelling, spell.warnings) };
}

/** A field name in our knob vocabulary, where the two agree: a resolved sampler's own key, or an SDK warning's feature
 *  name (`temperature`, `topP` and the rest are spelled identically on both sides). */
export function adjustedKnobOf(name: string): AdjustedKnob | undefined {
  return ADJUSTED_KNOBS.find((knob) => knob === name);
}

/** The warning for a knob the route drops: the one spelling of `sampling_knob_dropped`, named by the knob where it is one. */
export function droppedKnob(knob: AdjustedKnob | undefined, message: ScrubbedText): ScrubbedWarning {
  return { code: WARNING_CODE.samplingKnobDropped, ...(knob !== undefined ? { knob } : {}), message };
}

function droppedWarning(name: string, dropped: string): ScrubbedWarning {
  return droppedKnob(adjustedKnobOf(name), quotedText(`${name} ignored: ${dropped}`, NO_PROVIDER_SECRETS));
}

// One drop warning per stated sampler neither the plan's options nor its envelope carry.
function droppedWarnings(plan: SamplingPlan, dropped: string, sampling: ResolvedSampling): ScrubbedWarning[] {
  const carried = [...OPTION_KNOBS[plan.options], ...(plan.body?.knobs ?? [])];
  return Object.entries(sampling).flatMap(([name, value]) =>
    value === undefined || carried.some((carriedKnob) => carriedKnob === name) ? [] : [droppedWarning(name, dropped)],
  );
}

/** Spell `plan` over the turn's values: the samplers the V4 options carry, the body the row's spelling writes, and a
 *  warning in `warnings` for each sampler or stage that rides nowhere. A sampler the plan names unsent never reaches the
 *  options or the body. */
export function spellSampling(plan: SamplingPlan, values: SamplingValues, warnings: ScrubbedWarning[]): SpelledSampling {
  const sampling: MutableSampling = { ...spellValues(values.sampling, plan.values, (knob) => knobRides(plan, knob), warnings) };
  for (const knob of plan.unsent ?? []) {
    if (sampling[knob] !== undefined) {
      warnings.push(droppedWarning(knob, UNSENT));
    }
    sampling[knob] = undefined;
  }
  for (const { withheld, beside } of plan.interlocks ?? []) {
    if (sampling[withheld] !== undefined && sampling[beside] !== undefined) {
      warnings.push(droppedWarning(withheld, `this route's SDK drops it beside ${beside}`));
      sampling[withheld] = undefined;
    }
  }
  // The V4 options carry the set's own samplers, so the SDK is never handed one it would warn off.
  const options: ResolvedSampling = pickKeys(sampling, OPTION_KNOBS[plan.options]);
  if (plan.dropped !== undefined) {
    warnings.push(...droppedWarnings(plan, plan.dropped, sampling));
  }
  if (plan.body === undefined) {
    return { options, body: {} };
  }
  return {
    options,
    body: spellBody({
      sampling,
      features: plan.body.features,
      spelling: plan.values,
      knobs: new Set<SamplerKnob>(plan.body.knobs),
      warnings,
      values: { ...values, sampling },
    }),
  };
}
