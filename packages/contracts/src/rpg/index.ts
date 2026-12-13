// @orb/contracts/rpg — the front-door for the RPG lite substrate wire contracts. The
// shapes are split across sibling modules by concern (D15): internals stay flat, this index re-exports,
// consumer-invisible.
//
// LAWS honored across these modules:
//   • No `ownerId` (D23): every rpg shape is authority-derived through the chat FK chain; no wire shape
//     stamps an rpg owner.
//   • One home per axis: every string union is a tuple here; the db CHECK derives from it, no re-spell.
//   • Tool args are PROJECTION-CLEAN (`tools.ts`): no `.transform()`/branded ids (z.toJSONSchema throws on them).

export type {
  RpgActorEntry,
  RpgActorIdentity,
  RpgActorOp,
  RpgActorOpField,
  RpgActorRef,
  RpgActorVolatile,
  RpgInventoryItem,
  RpgNpcGuideField,
  RpgNpcRef,
  RpgRelationship,
} from "./actor.ts";
export {
  actorRefKey,
  RPG_NPC_GUIDE_FIELDS,
  rpgActorEntrySchema,
  rpgActorRefSchema,
  rpgNpcSlug,
  rpgPromotedCardDescription,
} from "./actor.ts";
export type { RpgClockTime, RpgWeather } from "./ambient.ts";
export {
  clockTimeOfDay,
  RPG_SCENE_LINE_LABEL,
  RPG_WEATHER_TYPES,
  rpgClockTimeSchema,
  rpgWeatherSchema,
  rpgWeatherTemperatureText,
  rpgWeatherText,
  TIME_OF_DAY,
  TIME_OF_DAY_HOURS,
} from "./ambient.ts";
export type { EmitRpgEvent, RpgBusEvent } from "./bus.ts";
export { RPG_BUS_EVENT_TYPES } from "./bus.ts";
export type {
  RpgDateMode,
  RpgDeliveryPath,
  RpgExtractionContext,
  RpgExtractionMode,
  RpgFoldFallbackReason,
  RpgGameConfig,
  RpgGameFeatures,
  RpgStateCaptureVehicle,
} from "./config.ts";
export {
  RPG_CARD_KEEP_LAST_DEFAULT,
  RPG_DATE_MODES,
  RPG_EXTRACTION_CONTEXTS,
  RPG_EXTRACTION_MODES,
  RPG_EXTRACTION_WINDOW_TOKENS_DEFAULT,
  RPG_EXTRACTION_WINDOW_TOKENS_MAX,
  RPG_EXTRACTION_WINDOW_TOKENS_MIN,
  RPG_RECENT_BEATS_KEEP_DEFAULT,
  RPG_RECONCILE_EVERY_BEATS_DEFAULT,
  RPG_RECONCILE_EVERY_BEATS_MAX,
  RPG_STATE_CAPTURE_VEHICLES,
  RPG_STEERING_NOTE_MAX,
  rpgGameConfigSchema,
} from "./config.ts";
export type {
  RpgCheckpointTrigger,
  RpgCyoaChoiceBehavior,
  RpgJournalType,
  RpgQuestStatus,
  RpgRelationshipKind,
  RpgTrackerCarrierClass,
  RpgTrackerShape,
} from "./enums.ts";
export {
  RPG_CHECKPOINT_SNAPSHOT_KINDS,
  RPG_CHECKPOINT_TRIGGERS,
  RPG_CYOA_CHOICE_BEHAVIORS,
  RPG_GAME_MODES,
  RPG_GAME_STATUSES,
  RPG_JOURNAL_TYPES,
  RPG_RELATIONSHIP_KINDS,
  RPG_SNAPSHOT_KIND,
  RPG_SNAPSHOT_KINDS,
  rpgCheckpointTriggerSchema,
  rpgGameModeSchema,
  rpgGameStatusSchema,
  rpgJournalTypeSchema,
} from "./enums.ts";
export type {
  ExtractionRefs,
  JsonSchemaNode,
  RpgExtraction,
  RpgExtractionDrop,
  RpgExtractionDropPlane,
  RpgExtractionSalvage,
  RpgMergeLosses,
  RpgPopulatePart,
  RpgPopulateSalvage,
  RpgRecordedToolCall,
  RpgRefusedQuestCall,
  RpgStateToolSchemas,
  RpgToolCall,
  RpgToolCallVerdict,
  RpgUnassembledValue,
  StateToolInputSchema,
} from "./extraction.ts";
export {
  expandPartyBatches,
  isPartyBatched,
  itemsOf,
  malformedToolCallDetails,
  PARTY_PLANE,
  parseToolCallArgs,
  partyBatchEntries,
  partyBatchEntrySchema,
  projectIssueSentValue,
  propsOf,
  RPG_NO_CHANGES_TOOL,
  RPG_POPULATE_PARTS,
  rpgExtractionSchema,
  rpgPopulateSheetSchema,
  rpgRecordedToolCallSchema,
  SENT_VALUE_MARKER,
  salvageArgs,
  sentValueAtPath,
  TARGET_REF_KEY,
  TOOL_ROUND_ARRAY_ARM_DEFS,
  TOOL_ROUND_ARRAY_ARMS,
  toolCallsToExtraction,
} from "./extraction.ts";
export type { ExtractionPromptContext } from "./extraction-prompt.ts";
export type { RpgAddJournalEntryInput } from "./inputs.ts";
export {
  rpgAddJournalEntryInputSchema,
  rpgCreateCheckpointInputSchema,
  rpgCreateGameInputSchema,
  rpgDeleteJournalEntryInputSchema,
  rpgDeleteQuestInputSchema,
  rpgDismissActorInputSchema,
  rpgEditJournalEntryInputSchema,
  rpgEditQuestObjectiveInputSchema,
  rpgEditSnapshotInputSchema,
  rpgListJournalInputSchema,
  rpgListTurnToolCallsInputSchema,
  rpgPatchActorInputSchema,
  rpgPatchSheetInputSchema,
  rpgPopulateFromCharacterInputSchema,
  rpgPromoteActorInputSchema,
  rpgReadGameInputSchema,
  rpgRestoreCheckpointInputSchema,
  rpgRollDiceInputSchema,
  rpgUpdateConfigInputSchema,
  rpgUpsertQuestInputSchema,
} from "./inputs.ts";
export type {
  CancelStateRoundsOp,
  ExportRpgGame,
  ImportRpgGame,
  RpgImportOutcome,
  RpgPortableGame,
  RpgPortableJournalEntry,
  RpgPortableSheet,
  RpgPortableSnapshot,
  RpgPortableTurnToolCalls,
} from "./owner-ops.ts";
export type { ChatRpgPointer } from "./pointer.ts";
export { chatRpgPointerSchema, isRpgEngaged } from "./pointer.ts";
export type { RpgStatAttributeDef, RpgStatProfile } from "./profile.ts";
export {
  meterDisplayNumber,
  RPG_PROFILE_D20,
  RPG_PROFILE_FREEFORM,
  RPG_PROFILE_MAX_ATTRIBUTES,
  RPG_SEED_HP_KEY,
  rpgAttributeModifier,
} from "./profile.ts";
export { RPG_PROSE_SLOTS } from "./prose.ts";
export {
  type HandDoorResult,
  handDoorResultSchema,
  type PopulateResult,
  type PromoteActorResult,
  populateResultSchema,
  promoteActorResultSchema,
  type ResyncResult,
  type RollDiceResult,
  resyncResultSchema,
  rollDiceResultSchema,
} from "./results.ts";
export type { RpgGameTemplate, RpgRuleset, RpgRulesetVocabulary } from "./ruleset.ts";
export {
  RPG_RULESET_CONSEQUENCE,
  RPG_RULESET_DEFAULT,
  RPG_RULESET_DICE,
  RPG_RULESET_LABEL,
  RPG_RULESETS,
  rpgGameTemplateSchema,
} from "./ruleset.ts";
export type { RpgSheet } from "./sheet.ts";
export { rpgSheetSchema } from "./sheet.ts";
export type {
  RpgFieldLocks,
  RpgPlot,
  RpgPortableCheckpoint,
  RpgQuest,
  RpgQuestObjective,
  RpgSnapshotState,
} from "./snapshot.ts";
export {
  rpgActorLockBase,
  rpgActorVolatileLockBase,
  rpgFieldLocksSchema,
  rpgPlotSchema,
  rpgQuestSchema,
  rpgSnapshotStateSchema,
} from "./snapshot.ts";
export type { RpgStateRoundTool, RpgStructuredChanges, RpgStructuredRoundShape } from "./structured-round.ts";
export { RPG_STRUCTURED_ROUND_SHAPES } from "./structured-round.ts";
export type {
  AddJournalEntryArgs,
  RollDiceToolResult,
  RpgToolName,
  SetTrackerArgs,
  UpdateInventoryArgs,
  UpdatePartyArgs,
  UpdateSceneArgs,
  UpsertQuestArgs,
} from "./tools.ts";
export {
  addJournalEntryArgsSchema,
  ROLL_DICE_TOOL_NAME,
  RPG_LITE_TOOL_NAMES,
  rollDiceToolResultSchema,
  rpgNameMatchKey,
  setTrackerArgsSchema,
  updateInventoryArgsSchema,
  updatePartyArgsSchema,
  updateSceneArgsSchema,
  upsertQuestArgsSchema,
} from "./tools.ts";
export type { RpgFlushOutcome, RpgTraceEvent, RpgTraceRecord } from "./trace.ts";
export { rpgTraceRecordSchema } from "./trace.ts";
export type {
  RpgTrackerCarrier,
  RpgTrackerDef,
  RpgTrackerValue,
  RpgTrackerValues,
  RpgTrackerWriteGroup,
} from "./tracker.ts";
export {
  RPG_HINT_MAX,
  RPG_TRACKER_COLOR_RE,
  RPG_TRACKER_VALUE_EMPTY,
  resolveTrackerMaxOverride,
  rpgTrackerAppliesToSchema,
  rpgTrackerDefSchema,
  rpgTrackerValuesSchema,
  sortTrackers,
  trackerCeiling,
  trackerNumber,
  trackerReading,
  trackerVocabulary,
} from "./tracker.ts";
export type {
  RpgActorView,
  RpgCheckpointView,
  RpgConfigView,
  RpgEffectiveDelivery,
  RpgGameView,
  RpgJournalEntryView,
  RpgParticipantActor,
  RpgQuestView,
  RpgRevealedMessage,
  RpgRevealedSpan,
  RpgRevealView,
  RpgStandingLie,
  RpgStateRoundOverflow,
  RpgToolCallDisclosure,
  RpgToolCallWithholdReason,
  RpgTrackerEntry,
  RpgTrackerOrb,
  RpgTrackerView,
  RpgTurnToolCallsView,
} from "./views.ts";
export {
  RPG_STATE_ROUND_FAILED_SUMMARY,
  rpgCheckpointViewSchema,
  rpgConfigViewSchema,
  rpgGameViewSchema,
  rpgJournalEntryViewSchema,
  rpgRevealViewSchema,
  rpgTrackerViewSchema,
  rpgTurnToolCallsViewSchema,
} from "./views.ts";
