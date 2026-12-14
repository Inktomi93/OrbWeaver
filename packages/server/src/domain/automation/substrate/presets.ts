// domain/automation/substrate/presets — the preset MINT substrate: resolve a caller's partial knob overrides
// against a preset's own descriptors (a typed refusal on anything off-shape or out of bounds), and project a
// def onto the picker's `RulePresetView`.
//
// WHY resolution is the erasure boundary's proof: `contract/presets.ts` erases each def's knob generic so the
// registry can be one exhaustive Record, and its builders read the bag as their own `TKnobs`. That cast is
// sound EXACTLY BECAUSE this pass runs first and refuses any bag that is not that schema — every declared key
// present, every value of its declared kind and within its declared bounds. A bad override never reaches a
// builder; it becomes a `RuleValidationError` (BAD_REQUEST) at the verb.
//
// Bounds are refused, never clamped: a host who typed 500 for a 2..200 cadence made a mistake worth telling
// them about, and a silent clamp is the kind of quiet wrongness this codebase's gates exist to prevent.

import type {
  AutomationActionInput,
  ChatTriggerType,
  DomainTriggerType,
  RulePresetEntityKind,
  RulePresetEntityRefValueOf,
  RulePresetId,
  RulePresetKnobDescriptor,
  RulePresetKnobValue,
  RulePresetKnobValues,
  RulePresetKnobView,
  RulePresetView,
} from "@orb/contracts/automation";
import { AUTOMATION_RULE_REFUSAL_CODE, RULE_PRESET_ENTITY_NOUNS, SPEND_ARM_TYPES } from "@orb/contracts/automation";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { z } from "zod";
import { RuleValidationError } from "../contract/errors.ts";
import type { ErasedRulePresetDef, RulePresetKnobSchema } from "../contract/presets.ts";
import { RULE_PRESETS } from "../contract/presets.ts";

function refuse(key: string, reason: string): never {
  throw new RuleValidationError(AUTOMATION_RULE_REFUSAL_CODE.presetKnob, `knob '${key}': ${reason}`);
}

function resolveNumber(key: string, descriptor: Extract<RulePresetKnobDescriptor, { kind: "number" }>, raw: RulePresetKnobValue | undefined): number {
  if (raw === undefined) {
    return descriptor.default;
  }
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return refuse(key, "expected a whole number");
  }
  if (raw < descriptor.min || raw > descriptor.max) {
    return refuse(key, `must be between ${descriptor.min} and ${descriptor.max}`);
  }
  return raw;
}

function resolveText(key: string, descriptor: Extract<RulePresetKnobDescriptor, { kind: "text" }>, raw: RulePresetKnobValue | undefined): string {
  if (raw === undefined) {
    return descriptor.default;
  }
  if (typeof raw !== "string") {
    return refuse(key, "expected text");
  }
  // The descriptor's OWN floor, not a hardcoded "non-empty": most text knobs feed an arm field
  // that is meaningless blank (`minLength: 1`), but a knob whose own semantics allow blank (`storyPacing`'s
  // "Standing direction", "" = none) declares `minLength: 0` and rides straight through.
  if (raw.length < descriptor.minLength) {
    return refuse(key, descriptor.minLength <= 1 ? "must not be empty" : `must be at least ${descriptor.minLength} characters`);
  }
  if (raw.length > descriptor.maxLength) {
    return refuse(key, `must be at most ${descriptor.maxLength} characters`);
  }
  return raw;
}

function resolveTextList(
  key: string,
  descriptor: Extract<RulePresetKnobDescriptor, { kind: "textList" }>,
  raw: RulePresetKnobValue | undefined,
): readonly string[] {
  if (raw === undefined) {
    return descriptor.default;
  }
  // Narrow off the value UNION, not `Array.isArray`: the scalar arms are what a list knob must refuse, and
  // `Array.isArray` on a union produces an intersection tsc can't reduce back to `readonly string[]`. Entry
  // TYPE is the wire schema's job (`rulePresetKnobValuesSchema` — `z.array(z.string())`); the per-entry
  // bounds below are this preset's.
  if (typeof raw === "number" || typeof raw === "string") {
    return refuse(key, "expected a list of text entries");
  }
  if (raw.length < descriptor.minItems || raw.length > descriptor.maxItems) {
    return refuse(key, `must have between ${descriptor.minItems} and ${descriptor.maxItems} entries`);
  }
  if (raw.some((entry) => entry.length === 0 || entry.length > descriptor.maxLength)) {
    return refuse(key, `every entry must be non-empty text of at most ${descriptor.maxLength} characters`);
  }
  return raw;
}

function resolveChoice(key: string, descriptor: Extract<RulePresetKnobDescriptor, { kind: "choice" }>, raw: RulePresetKnobValue | undefined): string {
  if (raw === undefined) {
    return descriptor.default;
  }
  if (typeof raw !== "string" || !descriptor.options.includes(raw)) {
    return refuse(key, `must be one of: ${descriptor.options.join(", ")}`);
  }
  return raw;
}

/** The id VALIDATOR per entity kind — a mapped-type Record, so a new entity kind without a schema fails
 *  `tsc`. This is what makes an `entityRef` knob's resolved value a BRANDED id rather than a hopeful cast:
 *  the mint substrate parses the caller's raw string through this before a preset builder ever reads it. */
export const RULE_PRESET_ENTITY_REF_SCHEMAS = {
  worldInfoBook: typeIdSchema(ID_PREFIX.worldBook),
} as const satisfies { readonly [TEntity in RulePresetEntityKind]: z.ZodType<RulePresetEntityRefValueOf<TEntity>> };

/** An ENTITY REFERENCE resolved against its axis. The one knob kind with NO descriptor default, and the
 *  refusal path above is exactly why: `resolveKnob` hands a descriptor default back UNVALIDATED, so a
 *  `default: ""` on a reference would ride straight into a mint and die deep inside the arm's own schema
 *  with a developer-shaped message. Here an absent override refuses at the knob, in the host's own noun —
 *  and a present one is PARSED through the axis's schema, which is what earns the branded id the preset
 *  builder reads (no `castId`). Whether the referenced entity still QUALIFIES (a book attached to this
 *  chat) stays `createRule`'s check: it is a live fact, not a shape, and it can change between the picker's
 *  render and the mint. */
function resolveEntityRef(key: string, descriptor: Extract<RulePresetKnobDescriptor, { kind: "entityRef" }>, raw: RulePresetKnobValue | undefined): string {
  const noun = RULE_PRESET_ENTITY_NOUNS[descriptor.entity];
  if (raw === undefined || raw === "") {
    return refuse(key, `choose a ${noun}`);
  }
  if (typeof raw !== "string") {
    return refuse(key, `expected a ${noun}`);
  }
  const parsed = RULE_PRESET_ENTITY_REF_SCHEMAS[descriptor.entity].safeParse(raw);
  if (!parsed.success) {
    return refuse(key, `that is not a ${noun} this app knows`);
  }
  return parsed.data;
}

/** One knob resolved against its descriptor. Exhaustive over `kind` (`default: never` is the pin — a new
 *  descriptor kind fails `tsc` here). */
function resolveKnob(key: string, descriptor: RulePresetKnobDescriptor, raw: RulePresetKnobValue | undefined): RulePresetKnobValue {
  switch (descriptor.kind) {
    case "number":
      return resolveNumber(key, descriptor, raw);
    case "text":
      return resolveText(key, descriptor, raw);
    case "textList":
      return resolveTextList(key, descriptor, raw);
    case "choice":
      return resolveChoice(key, descriptor, raw);
    case "entityRef":
      return resolveEntityRef(key, descriptor, raw);
    default: {
      const exhaustive: never = descriptor;
      throw new Error(`unhandled rule-preset knob kind: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** Resolve a caller's overrides into the COMPLETE, validated knob bag a preset's builder reads. An override
 *  naming a knob the preset does not declare is a refusal, not a silent drop — a typo'd knob key would
 *  otherwise mint a preset silently running its defaults. */
function resolveRulePresetKnobs(knobs: RulePresetKnobSchema, overrides: RulePresetKnobValues): Readonly<Record<string, RulePresetKnobValue>> {
  const unknownKey = Object.keys(overrides).find((key) => !Object.hasOwn(knobs, key));
  if (unknownKey !== undefined) {
    throw new RuleValidationError(AUTOMATION_RULE_REFUSAL_CODE.presetKnob, `knob '${unknownKey}' is not a knob of this rule preset`);
  }
  const resolved: Record<string, RulePresetKnobValue> = {};
  for (const [key, descriptor] of Object.entries(knobs)) {
    resolved[key] = resolveKnob(key, descriptor, overrides[key]);
  }
  return resolved;
}

/** Refuse a preset/chat mismatch, in the host's own vocabulary. BOTH directions are refused, not just the
 *  obviously-wrong one: a chat preset with no chat has no room to act in, and a GLOBAL preset handed a chat
 *  is a caller who thinks they are adding a room rule and would get a library-wide one — silently honouring
 *  either would be a surprise about scope, which is the one thing a rule must never be. */
export function assertRulePresetScope(preset: ErasedRulePresetDef, chatId: ChatId | null): void {
  if (preset.scope === "global" && chatId !== null) {
    throw new RuleValidationError(
      AUTOMATION_RULE_REFUSAL_CODE.presetScope,
      `"${preset.title}" is a library-wide rule — it is added from Settings → Automation, not to one chat`,
    );
  }
  if (preset.scope === "chat" && chatId === null) {
    throw new RuleValidationError(
      AUTOMATION_RULE_REFUSAL_CODE.presetScope,
      `"${preset.title}" watches one chat — open the chat you want it in and add it there`,
    );
  }
}

/** One rule a rule preset mints, as the mint authors it: the def's fields plus the title the set gives it. */
export interface PlannedRulePresetRule {
  readonly name: string;
  readonly description: string;
  readonly triggerType: ChatTriggerType | DomainTriggerType;
  readonly predicateCel: string | null;
  readonly arms: readonly AutomationActionInput[];
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour?: number;
}

/** A planned set: the rules, and the COMPLETE resolved knob bag the mint stamps as provenance. */
export interface PlannedRulePresetSet {
  readonly knobs: RulePresetKnobValues;
  readonly rules: readonly PlannedRulePresetRule[];
}

/** The mint's title for rule `i` of `n`. */
function rulePresetTitle(preset: ErasedRulePresetDef, index: number, count: number): string {
  return count > 1 ? `${preset.title} (${index + 1}/${count})` : preset.title;
}

/** Plan a preset's ordered rule set: resolve the caller's knob overrides against the preset's own descriptors, run
 *  its builder, and title each rule. Writes nothing and validates nothing beyond the knobs — the scope assertion is
 *  the caller's (it gates authority first), and the per-rule door is `planRule`/`validateRuleCreate`. ONE HOME for
 *  the mint and its dry run, so a check can never show a set the mint would not write. */
export function planRulePresetRules(preset: ErasedRulePresetDef, overrides: RulePresetKnobValues): PlannedRulePresetSet {
  const knobs = resolveRulePresetKnobs(preset.knobs, overrides);
  const rules = preset.rules(knobs);
  return {
    knobs,
    rules: rules.map((def, index) => ({
      name: rulePresetTitle(preset, index, rules.length),
      description: preset.summary,
      triggerType: def.triggerType,
      predicateCel: def.predicate,
      arms: def.arms,
      cooldownSeconds: def.cooldownSeconds ?? 0,
      ...(def.maxFiresPerHour === undefined ? {} : { maxFiresPerHour: def.maxFiresPerHour }),
    })),
  };
}

/** B10's saved-cast capture belt (build record §6.3) — resolve a caller's bag against a CHAT-scope
 *  preset's own descriptors, refusing a global one by name: a cast is a ROOM artifact, and a room's
 *  rule list structurally cannot hold a global preset's rules (`chat_id IS NULL`), so a global id in a
 *  cast is an authoring mistake worth naming, never a configuration. Exported through the front door
 *  for the roster-preset compose seam (the `resolveNotificationRecipients` posture) — the VALIDATION
 *  stays automation's one home; the caller injects it, never re-derives it. Returns the COMPLETE
 *  resolved bag (what the cast stores, and what a later re-mint hands back as overrides). */
export function resolveChatRulePresetKnobs(presetId: RulePresetId, overrides: RulePresetKnobValues): RulePresetKnobValues {
  const preset = RULE_PRESETS[presetId];
  if (preset.scope !== "chat") {
    throw new RuleValidationError(AUTOMATION_RULE_REFUSAL_CODE.presetScope, `"${preset.title}" is a library-wide rule preset — it cannot ride a saved cast`);
  }
  return resolveRulePresetKnobs(preset.knobs, overrides);
}

/** The knob value a SPEND PROBE hands a builder for one descriptor — its own default, and for the one kind
 *  that has none, a placeholder.
 *
 *  THE `entityRef` PLACEHOLDER IS A TYPE PROBE, NEVER A DEFAULT, and the distinction is the whole reason
 *  that kind carries no `default` (`@orb/contracts/automation`'s descriptor comment): a real default would
 *  ride `resolveKnob`'s unvalidated path into a MINT. Nothing here is minted, persisted, or validated — the
 *  bag exists only to make the builder run so its emitted arm TYPES can be read, and the value never leaves
 *  this function's call. Do not "fix" it into a descriptor default. */
function spendProbeValue(descriptor: RulePresetKnobDescriptor): RulePresetKnobValue {
  switch (descriptor.kind) {
    case "number":
    case "text":
    case "textList":
    case "choice":
      return descriptor.default;
    case "entityRef":
      return "";
    default: {
      const exhaustive: never = descriptor;
      throw new Error(`unhandled rule-preset knob kind: ${JSON.stringify(exhaustive)}`);
    }
  }
}

// Does this preset MINT A RECURRING CHARGE at its default knobs? DERIVED — the def's own builder is run and
//  its emitted arms are tested against the contract's `SPEND_ARM_TYPES`, so the picker's spend signal cannot
//  drift from what the mint actually creates. A hand-maintained `spends` flag on the def would be a boolean
//  an author forgets to flip, on a money surface.
//
//  WHY THIS ONE RUNS THE BUILDER WHILE `ruleCount` STAYS DATA — the ruling survives, its input changed. That
//  field is DATA precisely so the picker can say "(1/2)" before a build, and it can be: a preset's rule COUNT
//  is knob-independent. Spend is not. `clockFires` emits a `trigger_turn` under `firedArm: "narrate"` and a
//  free `post_notification` under `"notify"`, so no static fact about the def answers the question — only the
//  builder does. The DEFAULT bag is the honest input because it is the configuration a host mints by pressing
//  Add without touching a knob, which is exactly the row the catalogue is labelling.
function rulePresetSpendsAtDefaults(def: ErasedRulePresetDef): boolean {
  const probe: Record<string, RulePresetKnobValue> = {};
  for (const [key, descriptor] of Object.entries(def.knobs)) {
    probe[key] = spendProbeValue(descriptor);
  }
  const spendArms: readonly string[] = SPEND_ARM_TYPES;
  return def.rules(probe).some((rule) => rule.arms.some((arm) => spendArms.includes(arm.type)));
}

/** Project a def onto the picker's read model — the knob schema flattened to a keyed list. Carries no CEL
 *  and no arm templates (those are server logic; the client picks an id + knob values). */
export function toRulePresetView(def: ErasedRulePresetDef): RulePresetView {
  const knobs: RulePresetKnobView[] = Object.entries(def.knobs).map(([key, descriptor]) => ({ ...descriptor, key }));
  return {
    id: def.id,
    scope: def.scope,
    title: def.title,
    summary: def.summary,
    ruleCount: def.ruleCount,
    confirmFirst: def.confirmFirst,
    spends: rulePresetSpendsAtDefaults(def),
    knobs,
  };
}
