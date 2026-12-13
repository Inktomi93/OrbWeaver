import { MAX_USER_MACROS, userMacroViewSchema } from "@orb/contracts/preset";
import type {
  RpgActorView,
  RpgCheckpointView,
  RpgConfigView,
  RpgEffectiveDelivery,
  RpgGameView,
  RpgJournalEntryView,
  RpgQuestView,
  RpgRevealedMessage,
  RpgRevealedSpan,
  RpgRevealView,
  RpgStandingLie,
  RpgToolCallDisclosure,
  RpgTrackerEntry,
  RpgTrackerOrb,
  RpgTrackerView,
  RpgTurnToolCallsView,
} from "@orb/contracts/rpg";
import {
  RPG_DELIVERY_PATHS,
  RPG_FOLD_FALLBACK_REASONS,
  RPG_PROFILE_MAX_ATTRIBUTES,
  RPG_TOOL_CALL_WITHHOLD_REASONS,
  rpgActorIdentitySchema,
  rpgActorRefSchema,
  rpgActorVolatileSchema,
  rpgClockTimeSchema,
  rpgGameConfigSchema,
  rpgGameFeaturesSchema,
  rpgPlotSchema,
  rpgQuestStatusSchema,
  rpgRecordedToolCallSchema,
  rpgSheetSchema,
  rpgStatProfileSchema,
  rpgTrackerDefSchema,
  rpgTrackerValueSchema,
  rpgWeatherSchema,
} from "@orb/contracts/rpg";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { rpgCheckpointTriggerSchema, rpgGameModeSchema, rpgGameStatusSchema } from "#primitives/serde/chat-bundle";

/** The same two renderings for the extra inventory check that follows a round whose own writes landed: the failure says what
 *  was kept, not that the turn changed nothing. */
export const RPG_AUDIT_ROUND_FAILED_SUMMARY = "the extra inventory check failed, so this turn's other changes were kept but its inventory may be out of date";

/** WHAT A READER IS TOLD when the turn's state round could not RUN — one home, two renderings.
 *  The DURABLE row stores this sentence with the vehicle's own error appended (`<summary>: upstream 502 …`),
 *  which is what the host reads; every other viewer reads the summary BARE, because the tail is a provider
 *  diagnostic (endpoints, model ids, whatever the backend chose to put in an error body) and this read is
 *  MEMBER-gated. Composed at `domain/rpg/tools/rounds/` and projected in `domain/rpg/substrate/tool-call-visibility.ts`.
 */
export const RPG_STATE_ROUND_FAILED_SUMMARY = "the model call that records game state failed, so this turn changed nothing";

// Output-only projections close typed envelopes; stored state and model patch grammars remain unchanged.
const statProfileViewSchema = rpgStatProfileSchema.strict().extend({
  attributes: z.array(rpgStatProfileSchema.shape.attributes.element.strict()).max(RPG_PROFILE_MAX_ATTRIBUTES),
  range: rpgStatProfileSchema.shape.range.strict(),
  modifier: rpgStatProfileSchema.shape.modifier.strict(),
  resolution: z.union(rpgStatProfileSchema.shape.resolution.options.map((option) => option.strict())),
});
const actorRefViewSchema = z.union(rpgActorRefSchema.options.map((option) => option.strict()));
const actorIdentityViewSchema = rpgActorIdentitySchema.strict().extend({
  relationship: rpgActorIdentitySchema.shape.relationship.unwrap().strict(),
});
const trackerDefViewSchema = rpgTrackerDefSchema.strict();
const trackerValueViewSchema = rpgTrackerValueSchema.strict();
const actorVolatileViewSchema = rpgActorVolatileSchema.strict().extend({
  trackerValues: z.record(rpgActorVolatileSchema.shape.trackerValues.unwrap().keyType, trackerValueViewSchema),
  conditions: z.array(rpgActorVolatileSchema.shape.conditions.unwrap().element.strict()),
  inventory: z.array(rpgActorVolatileSchema.shape.inventory.unwrap().element.strict()),
  wallet: z.array(rpgActorVolatileSchema.shape.wallet.unwrap().element.strict()),
});
const plotViewSchema = rpgPlotSchema.strict().extend({ acts: z.array(rpgPlotSchema.shape.acts.unwrap().element.strict()) });
const rpgEffectiveDeliverySchema = z.strictObject({
  path: z.enum(RPG_DELIVERY_PATHS),
  fallbackReason: z.enum(RPG_FOLD_FALLBACK_REASONS).nullable(),
  structuredUnavailable: z.boolean(),
  stateRoundOverflow: z.strictObject({ connectionId: typeIdSchema(ID_PREFIX.userConnection), windowTokens: z.int() }).nullable(),
}) satisfies z.ZodType<RpgEffectiveDelivery>;
export const rpgGameViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.rpgGame),
  mode: rpgGameModeSchema,
  status: rpgGameStatusSchema,
  canPopulate: z.boolean(),
  extractionMode: rpgGameConfigSchema.shape.extractionMode,
  effectiveDelivery: rpgEffectiveDeliverySchema,
  publicConfig: z.strictObject({
    statProfile: statProfileViewSchema,
    ruleset: rpgGameConfigSchema.shape.ruleset,
    dateMode: rpgGameConfigSchema.shape.dateMode,
    immersiveHtml: z.boolean(),
    cyoa: z.boolean(),
    cyoaChoiceBehavior: rpgGameFeaturesSchema.shape.cyoaChoiceBehavior,
    plotProgression: z.boolean(),
  }),
}) satisfies z.ZodType<RpgGameView>;
const rpgActorViewSchema = z
  .strictObject({
    actorRef: actorRefViewSchema,
    name: z.string(),
    avatar: z.string().optional(),
    presence: z.boolean(),
    identity: actorIdentityViewSchema.nullable(),
    sheet: rpgSheetSchema.strict().extend({ trackerGrants: z.array(z.string()).readonly(), trackerRevokes: z.array(z.string()).readonly() }),
    sheetSavedAt: z.number().nullable(),
    volatile: actorVolatileViewSchema.nullable(),
    trackers: z.array(trackerDefViewSchema).readonly(),
  })
  .transform(({ avatar, ...view }) => ({ ...view, ...(avatar !== undefined ? { avatar } : {}) })) satisfies z.ZodType<RpgActorView>;
const rpgTrackerEntrySchema = z.strictObject({
  def: trackerDefViewSchema,
  value: trackerValueViewSchema.nullable(),
}) satisfies z.ZodType<RpgTrackerEntry>;
const rpgQuestViewSchema = z.strictObject({
  id: brandedId("RpgQuestId"),
  name: z.string(),
  status: rpgQuestStatusSchema,
  description: z.string(),
  objectives: z.array(z.strictObject({ id: z.string(), text: z.string(), completed: z.boolean() })).readonly(),
}) satisfies z.ZodType<RpgQuestView>;
const rpgTrackerOrbSchema = z.strictObject({
  key: z.string(),
  label: z.string(),
  value: z.number(),
  max: z.number().nullable(),
  color: z.string().nullable(),
  icon: z.string().nullable(),
}) satisfies z.ZodType<RpgTrackerOrb>;
export const rpgTrackerViewSchema = z.strictObject({
  ambient: z
    .strictObject({
      location: z.string(),
      calendarDate: z.string().nullable(),
      clock: rpgClockTimeSchema.strict().nullable(),
      weather: rpgWeatherSchema.strict().nullable(),
    })
    .nullable(),
  actors: z.array(rpgActorViewSchema).readonly(),
  cast: z.array(z.string()).readonly(),
  trackerDefs: z.array(trackerDefViewSchema).readonly(),
  gameTrackers: z.array(rpgTrackerEntrySchema).readonly(),
  quests: z.array(rpgQuestViewSchema).readonly(),
  plot: plotViewSchema.nullable(),
  recentBeats: z.array(z.string()).readonly(),
  trackersReadOnly: z.boolean(),
  trackerOrbs: z.array(rpgTrackerOrbSchema).readonly(),
  lockedPaths: z.array(z.string()).readonly(),
}) satisfies z.ZodType<RpgTrackerView>;
export const rpgJournalEntryViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.rpgJournal),
  type: z.string(),
  label: z.string(),
  title: z.string(),
  content: z.string(),
  createdAt: z.number(),
}) satisfies z.ZodType<RpgJournalEntryView>;
const rpgToolCallDisclosureSchema = rpgRecordedToolCallSchema.extend({
  withheld: z.enum(RPG_TOOL_CALL_WITHHOLD_REASONS).nullable(),
}) satisfies z.ZodType<RpgToolCallDisclosure>;
export const rpgTurnToolCallsViewSchema = z.strictObject({
  variantId: typeIdSchema(ID_PREFIX.messageVariant),
  calls: z.array(rpgToolCallDisclosureSchema).readonly(),
  failure: z.string().nullable(),
}) satisfies z.ZodType<RpgTurnToolCallsView>;
export const rpgConfigViewSchema = rpgGameConfigSchema
  .pick({
    statProfile: true,
    ruleset: true,
    extractionMode: true,
    extractionContext: true,
    stateCaptureVehicle: true,
    extractionWindowTokens: true,
    reconcileEveryBeats: true,
    dateMode: true,
    trackers: true,
    userMacros: true,
  })
  .strict()
  .extend({
    statProfile: statProfileViewSchema,
    trackers: z.array(trackerDefViewSchema),
    userMacros: z.array(userMacroViewSchema).max(MAX_USER_MACROS),
    steeringNote: rpgGameConfigSchema.shape.lite.unwrap().shape.steeringNote,
    gmPresetId: typeIdSchema(ID_PREFIX.preset).nullable(),
    ...rpgGameFeaturesSchema.shape,
    presetMacroNames: z.array(z.string()).readonly(),
  }) satisfies z.ZodType<RpgConfigView>;
const rpgRevealedSpanSchema = z.strictObject({
  tag: z.string(),
  revealLabel: z.string(),
  fields: z.array(z.strictObject({ key: z.string(), value: z.string() })).readonly(),
}) satisfies z.ZodType<RpgRevealedSpan>;
const rpgRevealedMessageSchema = z.strictObject({
  messageId: typeIdSchema(ID_PREFIX.message),
  createdAt: z.number(),
  spans: z.array(rpgRevealedSpanSchema).readonly(),
}) satisfies z.ZodType<RpgRevealedMessage>;
const rpgStandingLieSchema = z.strictObject({
  character: z.string(),
  type: z.string(),
  truth: z.string(),
  reason: z.string(),
  messageId: typeIdSchema(ID_PREFIX.message),
}) satisfies z.ZodType<RpgStandingLie>;
export const rpgRevealViewSchema = z.strictObject({
  messages: z.array(rpgRevealedMessageSchema).readonly(),
  standingLies: z.array(z.strictObject({ lies: z.array(rpgStandingLieSchema).readonly() })).readonly(),
}) satisfies z.ZodType<RpgRevealView>;

export const rpgCheckpointViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.rpgCheckpoint),
  label: z.string(),
  trigger: rpgCheckpointTriggerSchema,
  createdAt: z.number(),
}) satisfies z.ZodType<RpgCheckpointView>;
