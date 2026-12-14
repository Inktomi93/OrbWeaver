import { automationActionViewSchema, automationTriggerViewSchema, rulePresetIdSchema, rulePresetKnobValuesSchema } from "@orb/contracts/automation";
import type {
  BuddyCompanionView,
  BuddyExample,
  BuddyGreeting,
  BuddyHatchMirrorRow,
  BuddyLimitStop,
  BuddyMemoryView,
  BuddyPackLines,
  BuddyPet,
  BuddyPose,
  BuddyReactionView,
  BuddyRulePresetPreviewRule,
  BuddyRulePresetProposalView,
  BuddyRuleProposalField,
  BuddyRuleProposalView,
  BuddySettingReference,
  BuddySettingsSection,
  BuddyStats,
  CozyCreature,
  PetPack,
} from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIERS,
  BUDDY_BUILD_OUTCOMES,
  BUDDY_EVENTS,
  BUDDY_HATCH_MIRRORS,
  BUDDY_MEMORY_KINDS,
  BUDDY_MOODS,
  BUDDY_OWN_PET_PACK,
  BUDDY_PET_PACKS,
  BUDDY_POSES,
  BUDDY_REACTION_SOURCES,
  BUDDY_TEMPERAMENTS,
  buddyPetSchema,
  buddyRuleCreateProposalSchema,
  buddyRuleEditProposalSchema,
  COZY_PACK,
  DEFAULT_CREATURE,
  isAllowedSection,
  isBuddyProposableSetting,
  objectOf,
  RULE_PROPOSAL_FIELD_SCHEMAS,
} from "@orb/contracts/buddy";
import { USER_SETTINGS_SECTIONS, userSettingsSchema } from "@orb/contracts/settings";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";

/** The item path the plugin bundle is pinned and applied under, beside the proposal files' own paths. */
export const BUDDY_PLUGIN_ITEM = "plugin";

const buddyRulePresetPreviewRuleSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  trigger: automationTriggerViewSchema,
  predicateCel: z.string().nullable(),
  actions: z.array(automationActionViewSchema).readonly(),
  cooldownSeconds: z.number(),
  maxFiresPerHour: z.number(),
}) satisfies z.ZodType<BuddyRulePresetPreviewRule>;

const buddyRulePresetProposalViewSchema = z.strictObject({
  mode: z.literal("preset"),
  presetId: rulePresetIdSchema,
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  knobs: rulePresetKnobValuesSchema.optional(),
  name: z.string(),
  description: z.string(),
  trigger: automationTriggerViewSchema,
  actions: z.array(automationActionViewSchema).readonly(),
  rules: z.array(buddyRulePresetPreviewRuleSchema).readonly(),
}) satisfies z.ZodType<BuddyRulePresetProposalView>;

export const buddyRuleProposalViewSchema: z.ZodType<BuddyRuleProposalView> = z.union([
  buddyRuleCreateProposalSchema,
  buddyRuleEditProposalSchema,
  buddyRulePresetProposalViewSchema,
]);

/** One proposal field's schema, for `describe_rule`'s per-field answer, looked up by the name the model sends. */
export const buddyRuleProposalFieldSchemas: Readonly<Record<string, z.ZodType>> = RULE_PROPOSAL_FIELD_SCHEMAS;

/** One line per proposal field, in the host's words: `describe_rule`'s index, and the reason a field cannot reach the
 *  proposal shape without saying what it is for. `satisfies` fails `tsc` when a field is added without its line. */
export const BUDDY_RULE_PROPOSAL_FIELD_TEACHING = {
  name: "the rule's name, 1..120 characters",
  description: "one line on what the rule is for, or null",
  trigger: 'what starts the rule: a bus and a type, carrying that trigger\'s own fields; ask for field "trigger" to see every trigger',
  predicateCel: 'a CEL condition over the event and the room, or null; ask for field "predicateCel" for the roots',
  actions: "1..8 actions, each naming its type and that type's arguments; ask for field \"actions\" for every arm's arguments",
  matchAutomationEvents: "whether the rule's own actions may trigger it again (default false)",
  cooldownSeconds: "the minimum seconds between fires (default 0)",
  maxFiresPerHour: "the most fires in any hour (default 30, at most 240)",
  mode: '"create" for a new rule (an absent mode means create), "edit" to tune an existing rule, "preset" to mint a shipped rule preset; there is no delete',
  chatId: "the chat the rule watches, or null for the library-wide lane",
  ruleId: "the row an edit names, as find_rules lists it",
  fingerprint: "the row's fingerprint as you read it; a row that moved since is refused stale",
  presetId: "the rule preset to mint, as list_rule_presets lists it",
  knobs: "a rule preset's overrides, keyed by the knobKeys list_rule_presets gives",
} as const satisfies Record<BuddyRuleProposalField, string>;

/** The field index `describe_rule` answers when no field is named. */
export const buddyRuleProposalFields = (): readonly { readonly field: string; readonly meaning: string }[] =>
  Object.entries(BUDDY_RULE_PROPOSAL_FIELD_TEACHING).map(([field, meaning]) => ({ field, meaning }));

/** A section the buddy may propose a change in, as a wire field. */
export const buddySettingsSectionSchema = z.custom<BuddySettingsSection>((value) => typeof value === "string" && isAllowedSection(value));

/** Every user setting: each section of {@link USER_SETTINGS_SECTIONS}, each key from that section's schema, so the reference holds no list of its own. */
export function buddySettingsReference(): readonly BuddySettingReference[] {
  return USER_SETTINGS_SECTIONS.flatMap((section) =>
    Object.entries(objectOf(userSettingsSchema.shape[section])?.shape ?? {}).flatMap(([key, schema]): BuddySettingReference[] =>
      schema instanceof z.ZodType ? [{ section, key, schema, proposable: isBuddyProposableSetting(section, key) }] : [],
    ),
  );
}

const NO_PACK_LINES: BuddyPackLines = {
  talk: [],
  fed: [],
  "fed-favourite": [],
  played: [],
  "build-started": [],
  landed: [],
  failed: [],
  "limit-warning": [],
  capped: [],
  "plugin-approved": [],
  "memory-kept": [],
};

/** The most drawings the picker lists: the newest ones. */
export const BUDDY_DRAWN_PETS_MAX = 24;

export const buddyHatchMirrorRowSchema = z.enum(Object.keys(BUDDY_HATCH_MIRRORS) as [BuddyHatchMirrorRow]);

/** The reaction lines the pet's pack adds; a made-your-own sheet's pack adds none. */
export function buddyPackLines(pet: BuddyPet): BuddyPackLines {
  if (pet.pack === BUDDY_OWN_PET_PACK) {
    return NO_PACK_LINES;
  }
  const pack: PetPack = BUDDY_PET_PACKS[pet.pack];
  return pack.lines ?? NO_PACK_LINES;
}

const DEFAULT_PET_CREATURE: CozyCreature = DEFAULT_CREATURE;

/** The animation a bundled pet shows for `pose`, by its row name in the pack's atlas, through the pack's bound sprite. A
 *  creature the pack no longer holds shows the default pet's. */
export function creaturePose(creature: string, pose: BuddyPose): string {
  const found = Object.hasOwn(COZY_PACK.creatures, creature) ? COZY_PACK.creatures[creature] : undefined;
  return (found ?? DEFAULT_PET_CREATURE).sprite.rows[pose].name;
}

const MOOD_HOLD_MINUTES = 2;
const MOOD_DECAY_MINUTES = 15;
/** A new mood of lower priority waits this long after the last one landed. */
export const BUDDY_MOOD_HOLD_MS = MOOD_HOLD_MINUTES * MS_PER_MINUTE;
/** With no new host event for this long, a mood settles to `content`. */
export const BUDDY_MOOD_DECAY_MS = MOOD_DECAY_MINUTES * MS_PER_MINUTE;
/** The structured format a familiar's own model answers a reaction on: the forced tool's name, where the wire forces one. */
export const BUDDY_REACTION_FORMAT_NAME = "buddy_reaction";

const reactionViewSchema = z.strictObject({
  event: z.enum(BUDDY_EVENTS),
  line: z.string(),
  source: z.enum(BUDDY_REACTION_SOURCES),
  at: z.int(),
}) satisfies z.ZodType<BuddyReactionView>;

const limitStopSchema = z.strictObject({
  sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
  kind: z.enum(["warning", "reached"]),
}) satisfies z.ZodType<BuddyLimitStop>;

const statsSchema = z.strictObject({
  lore: z.int(),
  wit: z.int(),
  warmth: z.int(),
  mischief: z.int(),
  focus: z.int(),
}) satisfies z.ZodType<BuddyStats>;

export const buddyCompanionViewSchema = z.strictObject({
  name: z.string().nullable(),
  personality: z.string(),
  temperament: z.enum(BUDDY_TEMPERAMENTS),
  pet: buddyPetSchema,
  mood: z.enum(BUDDY_MOODS),
  pose: z.enum(BUDDY_POSES),
  animation: z.string(),
  asleep: z.boolean(),
  stats: statsSchema,
  bond: z.strictObject({ xp: z.int(), tier: z.enum(BUDDY_BOND_TIERS), nextTierXp: z.int().nullable() }),
  memoryOn: z.boolean(),
  stopped: limitStopSchema.nullable(),
  reaction: reactionViewSchema.nullable(),
  reactions: z.array(reactionViewSchema).readonly(),
}) satisfies z.ZodType<BuddyCompanionView>;

export const buddyGreetingSchema = z.strictObject({
  awayMs: z.int().nonnegative().nullable(),
  endedSince: z.array(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch), outcome: z.enum(BUDDY_BUILD_OUTCOMES), endedAt: z.int() })).readonly(),
  proposalsWaiting: z.int().nonnegative(),
  stopped: limitStopSchema.nullable(),
  story: z.string().min(1).nullable(),
}) satisfies z.ZodType<BuddyGreeting>;

export const buddyMemoryViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.buddyMemory),
  kind: z.enum(BUDDY_MEMORY_KINDS),
  text: z.string(),
  kept: z.boolean(),
  useCount: z.int().nonnegative(),
  lastUsedAt: z.int(),
  createdAt: z.int(),
}) satisfies z.ZodType<BuddyMemoryView>;

export const buddyExampleSchema = z.strictObject({ slug: z.string(), name: z.string() }) satisfies z.ZodType<BuddyExample>;
