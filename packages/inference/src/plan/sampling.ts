// `planSampling` — the sampling axis: where each resolved sampler rides on one chat api, and the one writer that spells
// a plan. The knob stage beneath it (`plan/request.ts`, and `resolve/effective-knobs.ts` for the readout) decides which
// samplers the turn sends and at what value; this file decides only where each one goes and under which name. The
// carriage is a total table over the chat api, because the one wire with two apis carries samplers differently on
// each. A sampler an api carries nowhere is named in a drop warning, never sent and never silently lost (D41).
//
// The writer runs after the backend's tokenizer has turned a word-keyed bias into ids, so it reads the turn's values
// at send time while the plan, fixed at compose time, holds every decision.

import type { AdjustedKnob } from "@orb/contracts/chat";
import { ADJUSTED_KNOBS } from "@orb/contracts/chat";
import type { ChatApi, Dialect, EndpointFeatures, ResolvedWarning, SamplerKnob, SamplerStage } from "@orb/contracts/inference";
import {
  ANTISLOP_FIELDS,
  BODY_SAMPLER_KNOBS,
  DEFAULT_SAMPLER_KEYS,
  SAMPLER_ENVELOPE_SPELLINGS,
  SAMPLER_KNOBS,
  SAMPLER_ORDER_TOKENS,
} from "@orb/contracts/inference";
import type { Candidates, SamplingTrait } from "../contract/compose.ts";
import type { ResolvedSampling } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { SamplerFeatures, SamplerOptionSet, SamplingPlan } from "../contract/sampling.ts";

const OPENROUTER_DIALECT: Dialect = "openrouter";
const TOP_K: SamplerKnob = "topK";
export const LOGIT_BIAS_BAN: NonNullable<EndpointFeatures["bannedStrings"]> = "logit-bias-ban";
export const VLLM_BAD_WORDS: NonNullable<EndpointFeatures["bannedStrings"]> = "vllm-bad-words";

function ridesBody(knob: SamplerKnob): boolean {
  return BODY_SAMPLER_KNOBS.some((body) => body === knob);
}

/** The samplers the V4 call options model. */
const STANDARD_OPTION_KNOBS: readonly SamplerKnob[] = SAMPLER_KNOBS.filter((knob) => !ridesBody(knob));

/** The samplers each option set carries. */
const OPTION_KNOBS: { readonly [S in SamplerOptionSet]: readonly SamplerKnob[] } = {
  none: [],
  standard: STANDARD_OPTION_KNOBS,
  "standard-with-top-k": [...STANDARD_OPTION_KNOBS, TOP_K],
};

/** The sampling the V4 options builder reads for each option set. It reads only the modelled fields, so the one key a
 *  set withholds is `topK`. */
const OPTION_VALUES: { readonly [S in SamplerOptionSet]: (sampling: ResolvedSampling) => ResolvedSampling } = {
  none: () => ({}),
  standard: ({ topK: _bodySpelled, ...standard }) => standard,
  "standard-with-top-k": (sampling) => sampling,
};

function samplerFeaturesOf(features: EndpointFeatures): SamplerFeatures {
  const { samplerKeys, samplerAliases, samplerOrder, samplerEnvelope, bannedStrings, antislop } = features;
  return { samplerKeys, samplerAliases, samplerOrder, samplerEnvelope, bannedStrings, antislop };
}

/** Where each chat api carries a sampler. A total table, so a new api fails `tsc` until it states its carriage. */
const CARRIAGE: { readonly [A in ChatApi]: (connection: Resolved) => SamplingPlan } = {
  // The openrouter provider spells `top_k` from the V4 option; `@ai-sdk/openai-compatible` and `@ai-sdk/openai` drop a
  // V4 `topK` with an `unsupported` warning, so on those transports it rides the body instead.
  "chat-completions": (connection) =>
    connection.dialect === OPENROUTER_DIALECT
      ? {
          options: "standard-with-top-k",
          body: { knobs: BODY_SAMPLER_KNOBS.filter((knob) => knob !== TOP_K), features: samplerFeaturesOf(connection.features) },
        }
      : {
          options: "standard",
          body: { knobs: BODY_SAMPLER_KNOBS, features: samplerFeaturesOf(connection.features) },
        },
  // The Responses body carries `temperature` and `top_p`; the SDK warns each other modelled option off the body itself
  // (`@ai-sdk/openai`'s responses `prepareRequest`), and that warning reaches the sampling receipt.
  responses: () => ({ options: "standard", dropped: "the /responses route carries no such sampler field" }),
  "anthropic-messages": () => ({ options: "standard-with-top-k", dropped: "the anthropic-messages wire carries no such sampler field" }),
  "google-generative-ai": () => ({ options: "standard-with-top-k", dropped: "the google-generative-ai wire carries no such sampler field" }),
  // The shipped curated row states `sampling: {}`, so nothing reaches this row there; a connection's own declared
  // sampling block outranks curated, and this row keeps that turn from sending the knobs in silence.
  "agent-sdk": () => ({ options: "none", dropped: "the bundled Claude runtime exposes no sampler knob on the agent-sdk wire" }),
};

/** The sampling candidates for `api` on this route: one, because no other axis can make a sampler give way. Its trait
 *  says whether the turn states any sampler. */
export function planSampling(api: ChatApi, connection: Resolved, sampling: ResolvedSampling): Candidates<SamplingPlan, SamplingTrait> {
  const stated = Object.values(sampling).some((value) => value !== undefined);
  return [{ tag: "demanded", option: CARRIAGE[api](connection), trait: stated ? "stated" : "stock", warnings: [] }];
}

/** The key the row spells `knob` under: its own, else the default vocabulary's. */
function samplerKeyOf(features: Pick<SamplerFeatures, "samplerKeys">, knob: SamplerKnob): string {
  return features.samplerKeys?.[knob] ?? DEFAULT_SAMPLER_KEYS[knob];
}

/** Every key the row spells `knob` under at the body's top level: its own key, then its aliases. */
export function samplerKeysOf(features: Pick<SamplerFeatures, "samplerKeys" | "samplerAliases">, knob: SamplerKnob): readonly string[] {
  return [samplerKeyOf(features, knob), ...(features.samplerAliases?.[knob] ?? [])];
}

/** Every body key a sampler can ride under on this row: what a translating route (Ollama's `/api/chat`, which takes them
 *  all in `options`) moves out of the OpenAI body. */
export function samplerBodyKeys(features: EndpointFeatures): ReadonlySet<string> {
  const order = features.samplerOrder === undefined ? [] : [SAMPLER_ORDER_TOKENS[features.samplerOrder].key];
  return new Set([...SAMPLER_KNOBS.flatMap((knob) => samplerKeysOf(features, knob)), ...order]);
}

// ── the writer ─────────────────────────────────────────────────────────────────────────────────────────────────

/** What the turn adds at send time: the samplers after the tokenizer resolved a word bias, whether the turn thinks, and
 *  the names a slop list must leave alone. */
export interface SamplingValues {
  readonly sampling: ResolvedSampling;
  readonly thinking: boolean;
  /** Absent on a turn that runs for no room: no names to allow, so no slop list rides at all. */
  readonly speakerNames?: readonly string[] | undefined;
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
  readonly knobs: ReadonlySet<SamplerKnob>;
  readonly warnings: ResolvedWarning[];
  readonly values: SamplingValues;
}

/** The order's tokens under its vocabulary's key. A stage the vocabulary cannot spell is a real drop, so it warns: the
 *  capability said the server orders it, the row disagrees. */
function spellOrder(order: readonly SamplerStage[], vocabulary: SamplerFeatures["samplerOrder"], warnings: ResolvedWarning[]): Record<string, unknown> {
  if (vocabulary === undefined) {
    warnings.push({ code: "sampling_knob_dropped", knob: "samplerOrder", message: "samplerOrder ignored: this endpoint's row spells no sampler order" });
    return {};
  }
  const spelling = SAMPLER_ORDER_TOKENS[vocabulary];
  const unspelled = order.filter((stage) => spelling.tokens[stage] === undefined);
  if (unspelled.length > 0) {
    warnings.push({
      code: "sampling_knob_dropped",
      knob: "samplerOrder",
      message: `samplerOrder stages ${unspelled.join(", ")} ignored: this endpoint's row has no token for them`,
    });
  }
  const tokens = order.flatMap((stage) => {
    const token = spelling.tokens[stage];
    return token === undefined ? [] : [token];
  });
  return tokens.length > 0 ? { [spelling.key]: tokens } : {};
}

/** The knobs the row's envelope carries, spelled inside it ({@link SAMPLER_ENVELOPE_SPELLINGS}), and which knobs those
 *  are, so the top level leaves them out. Every value is a number, a string or a flat list, the only shapes an envelope
 *  holds. */
function spellEnvelope({ sampling, features, knobs, values }: Spell): { readonly body: Record<string, unknown>; readonly carried: ReadonlySet<SamplerKnob> } {
  if (features.samplerEnvelope === undefined) {
    return { body: {}, carried: new Set<SamplerKnob>() };
  }
  const spelling = SAMPLER_ENVELOPE_SPELLINGS[features.samplerEnvelope];
  const carried = new Set<SamplerKnob>(spelling.knobs.filter((knob) => knobs.has(knob)));
  const envelope: Record<string, unknown> = {};
  for (const knob of carried) {
    const value = sampling[knob];
    if (value !== undefined) {
      envelope[DEFAULT_SAMPLER_KEYS[knob]] = value;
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

/** An antislop proxy's top-level fields ({@link ANTISLOP_FIELDS}): the whole phrase list, and the slop list with the
 *  room's names in its allow list, so the list never pushes down a name the story uses. A turn without the room's names
 *  (a digest, a caption) sends no slop list: its stock fantasy names include the characters' own. */
function spellAntislop({ sampling, features, knobs, values }: Spell): Record<string, unknown> {
  if (features.antislop !== true) {
    return {};
  }
  const phrases = knobs.has("bannedStrings") ? sampling.bannedStrings : undefined;
  const names = values.speakerNames;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The knobs left for the top level, each under the row's key and aliases; the phrase ban rides as `false` bias keys on
 *  a `logit-bias-ban` row. */
function spellTopLevel({ sampling, features, knobs }: Spell, carried: ReadonlySet<SamplerKnob>): Record<string, unknown> {
  const biasKey = samplerKeyOf(features, "logitBias");
  const antislop = features.antislop === true;
  const bansAsBias = features.bannedStrings === LOGIT_BIAS_BAN && !antislop;
  // The proxy and the bias spelling take the phrases in their own field, so the row's phrase key stays off the body.
  const phrasesElsewhere = bansAsBias || antislop;
  const spelled: Record<string, unknown> = {};
  for (const knob of knobs) {
    const value = sampling[knob];
    if (value !== undefined && !carried.has(knob) && !(knob === "bannedStrings" && phrasesElsewhere)) {
      for (const key of samplerKeysOf(features, knob)) {
        spelled[key] = value;
      }
    }
  }
  if (bansAsBias && sampling.bannedStrings !== undefined && knobs.has("bannedStrings")) {
    // `false` is the server's hard ban on every token of the key, so only one-token phrases reach here (the backend's
    // `resolveBannedPhrases`); the user's own bias keeps its entries, and a phrase it also biases is banned.
    const existing = spelled[biasKey];
    const bias: Record<string, unknown> = isRecord(existing) ? existing : {};
    spelled[biasKey] = { ...bias, ...Object.fromEntries(sampling.bannedStrings.map((phrase) => [phrase, false])) };
  }
  return spelled;
}

/** The named knobs present on `sampling`, spelled where the row takes them, plus the stage order when it rides. */
function spellBody(spell: Spell): Record<string, unknown> {
  const envelope = spellEnvelope(spell);
  const body = { ...spellTopLevel(spell, envelope.carried), ...envelope.body, ...spellAntislop(spell) };
  const order = spell.sampling.samplerOrder;
  return order === undefined ? body : { ...body, ...spellOrder(order, spell.features.samplerOrder, spell.warnings) };
}

/** A field name in our knob vocabulary, where the two agree: a resolved sampler's own key, or an SDK warning's feature
 *  name (`temperature`, `topP` and the rest are spelled identically on both sides). */
export function adjustedKnobOf(name: string): AdjustedKnob | undefined {
  return ADJUSTED_KNOBS.find((knob) => knob === name);
}

/** One drop warning per stated sampler the plan's options do not carry, on an api with no body field for a sampler. */
function droppedWarnings(plan: SamplingPlan, dropped: string, sampling: ResolvedSampling): ResolvedWarning[] {
  const carried = OPTION_KNOBS[plan.options];
  return Object.entries(sampling).flatMap(([name, value]): ResolvedWarning[] => {
    if (value === undefined || carried.some((carriedKnob) => carriedKnob === name)) {
      return [];
    }
    const knob = adjustedKnobOf(name);
    return [{ code: "sampling_knob_dropped", ...(knob !== undefined ? { knob } : {}), message: `${name} ignored: ${dropped}` }];
  });
}

/** Spell `plan` over the turn's values: the samplers the V4 options carry, the body the row's spelling writes, and a
 *  warning in `warnings` for each sampler or stage that rides nowhere. */
export function spellSampling(plan: SamplingPlan, values: SamplingValues, warnings: ResolvedWarning[]): SpelledSampling {
  const options = OPTION_VALUES[plan.options](values.sampling);
  if (plan.body === undefined) {
    warnings.push(...droppedWarnings(plan, plan.dropped, values.sampling));
    return { options, body: {} };
  }
  return {
    options,
    body: spellBody({ sampling: values.sampling, features: plan.body.features, knobs: new Set<SamplerKnob>(plan.body.knobs), warnings, values }),
  };
}
