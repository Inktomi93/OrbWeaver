// The preset control registry: one entry per preset setting, keyed by its `UserIntent` field (the `advanced` group's
// fields flattened), each stating its kind and its scope. Every list a reader needs derives from it: the capability
// knobs and `statesKnob`, the knobs a dropped-setting warning may name, and the fields a background task's preset
// carries. A new intent field fails `tsc` in `statedOnRoutes` (`./index.ts`) until it has an entry, and a sampler knob
// fails here until its entry is a sampler.
//
// A control is keyed to the capability fact that gates it, never to a provider: a custom connection states its facts
// and the controls follow them (D68). A model control also names the compose axis that carries it on a route, so the
// preset screen's carriage (`./carriage.ts`) asks that axis's planner, and a new intent entry fails `tsc` until it does.
//
// This file imports neither `./index.ts` nor the `#inference` barrel, not even for a type: `../inference/warnings.ts`
// reads the adjusted list derived from this table, and `./index.ts` reads `../inference/warnings.ts`, so either import
// closes an import cycle. The registry is typed by its own keys, and `./index.ts` checks them against `UserIntent` both
// ways: an intent field with no entry fails `tsc` in `statedOnRoutes`, and so does an entry for a field the intent does
// not have. The axis tuple is read as a type only, so no runtime edge leaves this file but the capability reads.

import type { GenerationCapability, SamplerKnob } from "../inference/capability/generation.ts";
import { SAMPLER_KNOBS } from "../inference/capability/generation.ts";
import { honoursParallelControl, reasoningReplayOf } from "../inference/capability/reads.ts";
import type { ComposeAxis } from "../inference/compose-axes.ts";

// Where a setting acts: `chat` = only on a chat turn; `role` = also on a background task's preset (D304).
const CONTROL_SCOPES = ["chat", "role"] as const;
type ControlScope = (typeof CONTROL_SCOPES)[number];

// What a control is: a sampler, a model control outside the sampling block, or a setting of this app.
const CONTROL_KINDS = ["sampler", "intent", "ours"] as const;
type ControlKind = (typeof CONTROL_KINDS)[number];

// When a turn names a dropped value (a `sampling_knob_dropped` warning): always, as the entry's `reportsDrop` says, or never.
const DROP_REPORTS = ["always", "per-entry", "never"] as const;
type DropReport = (typeof DROP_REPORTS)[number];

interface KindRule {
  /** The capability can rule the control out, so `statesKnob` answers for it. */
  readonly gatesCapability: boolean;
  readonly dropReport: DropReport;
}

/** What each kind of control means to the derived lists. Every list reads its kind's rule from here, so a new kind
 *  fails `tsc` until it states both. */
export const KIND_RULES = {
  sampler: { gatesCapability: true, dropReport: "always" },
  intent: { gatesCapability: true, dropReport: "per-entry" },
  ours: { gatesCapability: false, dropReport: "never" },
} as const satisfies Readonly<Record<ControlKind, KindRule>>;

/** The kinds whose rule has the shape `Rule`. */
export type ControlKindWhere<Rule> = { [Kind in ControlKind]: (typeof KIND_RULES)[Kind] extends Rule ? Kind : never }[ControlKind];

/** Does the model take this control? A control it cannot take is hidden by the editor and removed from a turn. */
type CapabilityQuestion = (capability: GenerationCapability) => boolean;

/** A sampler: the capability's `sampling` block states it, and a drop is always reported. */
interface SamplerControl {
  readonly kind: Extract<ControlKind, "sampler">;
  readonly scope: ControlScope;
}

/** Where a route carries a model control: the compose axis whose planner spells it, or the route's folded capability
 *  alone where no planner spells it (the capability fact is already the route's). */
export type ControlCarrier = ComposeAxis | "capability";

/** A model control outside the sampling block: its capability question, whether a turn names its drop (a
 *  `sampling_knob_dropped` warning), and what carries it on a route. */
interface IntentControl {
  readonly kind: Extract<ControlKind, "intent">;
  readonly scope: ControlScope;
  readonly states: CapabilityQuestion;
  readonly reportsDrop: boolean;
  readonly carriedBy: ControlCarrier;
}

/** A setting of this app, not of the model (caps, compaction, caching, message handling): it always applies. */
interface OursControl {
  readonly kind: Extract<ControlKind, "ours">;
  readonly scope: ControlScope;
}

/** The effort field holds two controls: `states` answers for the level select, `off` for the Reasoning switch,
 *  which stores its off as `effort: "none"`. */
interface EffortControl extends IntentControl {
  readonly off: CapabilityQuestion;
}

/** The entry a field must have: a sampler field is a sampler and effort carries the switch. An `advanced` field is
 *  chat-only because `RolePresetParams` picks only top-level intent fields, which `./index.ts` checks. */
type ControlFor<Field extends PropertyKey> = Field extends SamplerKnob ? SamplerControl : Field extends "effort" ? EffortControl : IntentControl | OursControl;

/** The table, returned as given: each entry fits its field, and every sampler knob has a sampler entry. */
function controlTable<const Table extends { readonly [Field in keyof Table]: ControlFor<Field> } & Readonly<Record<SamplerKnob, SamplerControl>>>(
  table: Table,
): Table {
  return table;
}

// Reasoning cannot turn off on a model without reasoning, or on one that always reasons.
const reasoningSwitchable: CapabilityQuestion = (capability) => capability.reasoning.mode !== "none" && capability.reasoning.mandatory !== true;

/** The preset control registry. The derived lists below read it; nothing restates a member. */
export const PRESET_CONTROLS = controlTable({
  // An adaptive model takes a level too; a budget model derives its budget from the budget control, and takes a level
  // only where its row names the levels that ride beside the budget.
  effort: {
    kind: "intent",
    carriedBy: "reasoning",
    scope: "role",
    reportsDrop: false,
    states: ({ reasoning }) =>
      ((reasoning.mode === "effort" || reasoning.mode === "adaptive") && (reasoning.effortLevels?.length ?? 0) > 0) ||
      (reasoning.mode === "budget" && (reasoning.budgetEffortLevels?.length ?? 0) > 0),
    off: reasoningSwitchable,
  },
  thinkingBudgetTokens: {
    kind: "intent",
    carriedBy: "reasoning",
    scope: "role",
    reportsDrop: true,
    states: (capability) => capability.reasoning.mode === "budget" && capability.reasoning.budgetRange !== undefined,
  },
  thinkingDisplay: {
    kind: "intent",
    carriedBy: "reasoning",
    scope: "chat",
    reportsDrop: false,
    states: (capability) => capability.reasoning.mode !== "none" && (capability.reasoning.displayModes?.length ?? 0) > 0,
  },
  // A route states the execution modes it takes (the Responses body's `reasoning.mode`); the turned value rides a
  // warning of its own, so the `sampling_knob_dropped` list does not name it.
  reasoningMode: {
    kind: "intent",
    carriedBy: "capability",
    scope: "chat",
    reportsDrop: false,
    states: (capability) => (capability.reasoning.executionModes?.length ?? 0) > 0,
  },
  carryReasoning: {
    kind: "intent",
    carriedBy: "reasoning",
    scope: "chat",
    reportsDrop: true,
    states: (capability) => reasoningReplayOf(capability) !== "none",
  },
  reasoningSeed: {
    kind: "intent",
    carriedBy: "turns",
    scope: "chat",
    reportsDrop: false,
    states: (capability) => capability.reasoning.mode !== "none" && capability.reasoning.seedable === true,
  },
  maxOutputTokens: { kind: "ours", scope: "role" },
  // A role field: on a route whose window the request sets, every role sends its own preset's window.
  maxContextTokens: { kind: "ours", scope: "role" },
  providerContextCompression: {
    kind: "intent",
    carriedBy: "capability",
    scope: "chat",
    reportsDrop: true,
    states: (capability) => capability.contextCompression === true,
  },
  responseCache: { kind: "ours", scope: "role" },
  temperature: { kind: "sampler", scope: "role" },
  topP: { kind: "sampler", scope: "role" },
  topK: { kind: "sampler", scope: "role" },
  minP: { kind: "sampler", scope: "role" },
  topA: { kind: "sampler", scope: "role" },
  frequencyPenalty: { kind: "sampler", scope: "role" },
  presencePenalty: { kind: "sampler", scope: "role" },
  repetitionPenalty: { kind: "sampler", scope: "role" },
  repetitionPenaltyRange: { kind: "sampler", scope: "role" },
  typicalP: { kind: "sampler", scope: "role" },
  topNSigma: { kind: "sampler", scope: "role" },
  xtcProbability: { kind: "sampler", scope: "role" },
  xtcThreshold: { kind: "sampler", scope: "role" },
  dryMultiplier: { kind: "sampler", scope: "role" },
  dryBase: { kind: "sampler", scope: "role" },
  dryAllowedLength: { kind: "sampler", scope: "role" },
  dryPenaltyLastN: { kind: "sampler", scope: "role" },
  drySequenceBreakers: { kind: "sampler", scope: "role" },
  mirostatMode: { kind: "sampler", scope: "role" },
  mirostatTau: { kind: "sampler", scope: "role" },
  mirostatEta: { kind: "sampler", scope: "role" },
  dynatempRange: { kind: "sampler", scope: "role" },
  dynatempExponent: { kind: "sampler", scope: "role" },
  smoothingFactor: { kind: "sampler", scope: "role" },
  smoothingCurve: { kind: "sampler", scope: "role" },
  adaptiveTarget: { kind: "sampler", scope: "role" },
  adaptiveDecay: { kind: "sampler", scope: "role" },
  minKeep: { kind: "sampler", scope: "role" },
  bannedStrings: { kind: "sampler", scope: "role" },
  // The preset's word lists: their phrases ride as banned phrases and word bias, so a model that takes neither cannot
  // apply them. A list a turn cannot use (a metered row, a name the library does not hold) is a named drop.
  wordLists: {
    kind: "intent",
    carriedBy: "capability",
    scope: "role",
    reportsDrop: true,
    states: ({ sampling }) => sampling.logitBias === true || sampling.bannedStrings === true,
  },
  wordExtras: { kind: "ours", scope: "role" },
  // Chat-only: forcing every reply to its output cap would make a name pick ramble and pad a structured reply.
  banEos: { kind: "sampler", scope: "chat" },
  samplerOrder: {
    kind: "intent",
    carriedBy: "sampling",
    scope: "role",
    reportsDrop: true,
    states: (capability) => capability.sampling.samplerOrder !== undefined,
  },
  // An antislop proxy takes the list by name; any other server that takes word bias pushes its phrases down (D358).
  slopList: {
    kind: "intent",
    carriedBy: "sampling",
    scope: "role",
    reportsDrop: true,
    states: ({ sampling }) => sampling.slopList === true || sampling.logitBias === true,
  },
  slopStrength: { kind: "intent", carriedBy: "sampling", scope: "role", reportsDrop: true, states: (capability) => capability.sampling.slopStrength === true },
  seed: { kind: "sampler", scope: "role" },
  logitBias: { kind: "sampler", scope: "role" },
  stop: { kind: "sampler", scope: "role" },
  verbosity: { kind: "intent", carriedBy: "capability", scope: "chat", reportsDrop: false, states: (capability) => (capability.verbosity?.length ?? 0) > 0 },
  replyMedia: {
    kind: "intent",
    carriedBy: "capability",
    scope: "chat",
    reportsDrop: true,
    states: (capability) => capability.output.modalities.includes("image"),
  },
  logprobs: { kind: "intent", carriedBy: "capability", scope: "chat", reportsDrop: true, states: (capability) => capability.logprobs !== undefined },
  compaction: { kind: "ours", scope: "chat" },
  // The values of the Chat connection's declared parameters: the server's own, so no capability rules them out.
  serverParams: { kind: "ours", scope: "chat" },
  claudeEnv: { kind: "ours", scope: "chat" },
  squashSystemMessages: { kind: "ours", scope: "chat" },
  roleHandling: { kind: "ours", scope: "chat" },
  // A model that calls one tool at a time has nothing for the switch to change.
  parallelToolCalls: {
    kind: "intent",
    carriedBy: "tools",
    scope: "chat",
    reportsDrop: true,
    states: (capability) => capability.tools?.parallel === true && honoursParallelControl(capability),
  },
});

type Controls = typeof PRESET_CONTROLS;

/** Every preset setting by its field name: `UserIntent`'s fields, with the `advanced` group's fields flattened. */
export type PresetControlField = keyof Controls;

/** The fields whose entry has the shape `Shape`. */
export type PresetControlFieldWhere<Shape> = {
  [Field in PresetControlField]: Controls[Field] extends Shape ? Field : never;
}[PresetControlField];

// The Reasoning switch: a capability knob with no field of its own, stored as `effort: "none"`.
export const REASONING_SWITCH = "reasoning";

export type CapabilityField = PresetControlFieldWhere<{ readonly kind: ControlKindWhere<{ readonly gatesCapability: true }> }>;

/** Every preset control a capability can rule out: each sampler and intent control, and the Reasoning switch. */
export type CapabilityKnob = CapabilityField | typeof REASONING_SWITCH;

/** A field a non-chat model role takes from its preset (D304). */
export type RolePresetField = PresetControlFieldWhere<{ readonly scope: "role" }>;

function isControlField(key: string): key is PresetControlField {
  return Object.hasOwn(PRESET_CONTROLS, key);
}

const PRESET_CONTROL_FIELDS: readonly PresetControlField[] = Object.keys(PRESET_CONTROLS).filter(isControlField);

function isCapabilityField(field: PresetControlField): field is CapabilityField {
  return KIND_RULES[PRESET_CONTROLS[field].kind].gatesCapability;
}

function isRolePresetField(field: PresetControlField): field is RolePresetField {
  return PRESET_CONTROLS[field].scope === "role";
}

/** The fields a background task's preset carries. */
export const ROLE_PRESET_FIELDS: readonly RolePresetField[] = PRESET_CONTROL_FIELDS.filter(isRolePresetField);

export function isSamplerKnob(knob: CapabilityField): knob is SamplerKnob {
  return SAMPLER_KNOBS.some((sampler) => sampler === knob);
}

/** Can this preset control act on the model at all? The one home of the question (D68): the editor renders only a
 *  stated control, and a turn announces a drop only for one, so a control the provider cannot apply is neither shown
 *  nor named. */
export function statesKnob(capability: GenerationCapability, knob: CapabilityKnob): boolean {
  if (knob === REASONING_SWITCH) {
    return PRESET_CONTROLS.effort.off(capability);
  }
  if (isSamplerKnob(knob)) {
    const stated = capability.sampling[knob];
    return stated !== undefined && stated !== false;
  }
  return PRESET_CONTROLS[knob].states(capability);
}

/** Does a stored value of this field apply on the model? An app setting always does. */
export function controlApplies(capability: GenerationCapability, field: PresetControlField): boolean {
  return !isCapabilityField(field) || statesKnob(capability, field);
}

/** What carries this control on a route: a sampler rides the sampling axis, the Reasoning switch the reasoning axis, and
 *  every other model control names its own carrier in the registry. */
export function carrierOf(knob: CapabilityKnob): ControlCarrier {
  if (knob === REASONING_SWITCH) {
    return "reasoning";
  }
  if (isSamplerKnob(knob)) {
    return "sampling";
  }
  return PRESET_CONTROLS[knob].carriedBy;
}

/** Is this control a sampler, whose carriage on a route is the sampling plan's for that knob? */
export function isSamplerControl(knob: CapabilityKnob): knob is SamplerKnob {
  return knob !== REASONING_SWITCH && isSamplerKnob(knob);
}
