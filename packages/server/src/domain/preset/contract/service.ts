// The typed API surface: PresetContext (the DI bundle) and PresetService. preset is a leaf user-scoped CRUD
// feature and gates by `ownerId === userId` — no injected guard. Its cross-feature ports are the chat-role
// CAPABILITY read and the preset CARRIAGE read (`resolveEffective`): the type is declared here, the runtime op is wired at the composition
// root, so preset never imports `connection` (the sideways-import ban, Constitution.md §2).

import type { ResolveVisibleRoomsOp } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { ResolveChatCapabilityOp } from "@orb/contracts/inference";
import type {
  EffectivePreset,
  PresetDetail,
  PresetFilePreview,
  PresetImportOutcome,
  PresetSummary,
  PresetUsageView,
  ResolvePresetCarriageOp,
} from "@orb/contracts/preset";
import type { ExportPresetScripts, ImportPresetScripts, ListPresetScriptKeys, PlanPresetScripts, RemoveUnattachedScripts } from "@orb/contracts/regex";
import type { LoadUserSettings } from "@orb/contracts/settings";
import type { EmitUserEvent } from "@orb/contracts/user-bus";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { ChatId, PresetId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditWiring, Logger } from "#foundation/observability";
import type {
  CreatePresetParams,
  GetPresetParams,
  ImportPresetFileParams,
  ListPresetsParams,
  ListPresetUsageParams,
  RemovePresetParams,
  ResetToDefaultParams,
  ResolveEffectiveParams,
  UpdatePresetParams,
} from "./params.ts";

/**
 * The injected BACKWARD-BINDINGS read — "where is this preset bound from outside the library".
 *
 * Injected rather than queried here because BOTH of its facts belong to other domains: the active pick is
 * `settings`' `UserSettings.seeds.defaultPresetId`, and the GM redirect is `rpg_games.gmPresetId` joined to
 * rooms whose visibility only chat can decide (D18). preset imports none of them, so the composition root
 * assembles its inputs ({@link PresetUsageDeps}) and preset owns the rule (`verbs/resolve-preset-usage.ts`). The
 * listUsage verb still owns the GATE: it resolves the preset as readable-by-this-caller first.
 */
export type ResolvePresetUsageOp = (principal: Principal, presetId: PresetId) => Promise<PresetUsageView>;

/** The three foreign facts {@link ResolvePresetUsageOp}'s producer reads, each wired at the composition root:
 *  settings' user settings (the active pick), rpg's GM-voice rooms, and chat's leak-safe room filter. */
export interface PresetUsageDeps {
  readonly loadUserSettings: LoadUserSettings;
  readonly listGmPresetChatIds: (presetId: PresetId) => Promise<readonly ChatId[]>;
  readonly resolveVisibleRooms: ResolveVisibleRoomsOp;
}

/** The DI bundle the preset verbs close over, wired at the composition root. */
export interface PresetContext {
  readonly logger: Logger;
  readonly db: Db;
  readonly now: Clock;
  readonly newPresetId: () => PresetId;
  readonly audit: AuditWiring["log"];
  /** Fires `presetsChanged` with the acting owner's `userId` after every preset mutation's durable write,
   *  so a second device's list refetches. */
  readonly emitUserEvent: EmitUserEvent;
  /** The caller's OWN chat-role capability — the SAME read the editor's params panel already consumes, so the
   *  effective projection and the capability card can never disagree about the model. */
  readonly resolveChatCapability: ResolveChatCapabilityOp<AbortSignal>;
  /** What the preset's controls can do on that same connection, every offered route asked. */
  readonly resolvePresetCarriage: ResolvePresetCarriageOp<AbortSignal>;
  /** The caller's backward bindings for one preset — the CONTEXT panel's "used by" block. */
  readonly resolvePresetUsage: ResolvePresetUsageOp;
  /** The regex domain's preset script lift, the one the profile folder's import uses, for a SillyTavern preset's
   *  own scripts on the single-file door. */
  readonly importPresetScripts: ImportPresetScripts;
  /** That lift's dry run, so the single-file preview names what the run does with each script. */
  readonly planPresetScripts: PlanPresetScripts;
  /** The scripts each owned preset holds, which are part of a preset's import identity. */
  readonly listPresetScriptKeys: ListPresetScriptKeys;
  /** Each owned preset's attached scripts, which a preset export carries. */
  readonly exportPresetScripts: ExportPresetScripts;
  /** The regex domain's delete of named scripts that sit on no attachment, for the scripts a deleted preset leaves. */
  readonly removeUnattachedScripts: RemoveUnattachedScripts;
}

export type PresetAssemblyContext = DbAssemblyInput<PresetContext>;

/** The generation-config library surface. All verbs are owner-scoped: reads return the owner's rows union
 *  the shared system default; writes touch only the owner's rows. */
export interface PresetService {
  /** Write a new owned preset (audits `preset.create`); returns the full detail. */
  readonly create: (params: CreatePresetParams) => Promise<PresetDetail>;
  /** The owner's library rows PLUS the shared system default, as summaries. */
  readonly list: (params: ListPresetsParams) => Promise<PresetSummary[]>;
  /** One preset readable by this owner (their own OR the system default); throws `PresetNotFoundError`. */
  readonly get: (params: GetPresetParams) => Promise<PresetDetail>;
  /** Patch an owned preset; targeting the system default COWs into a new owned fork (NEW id
   *  returned). Throws `PresetNotFoundError` when no owned row matches. Audits the write. */
  readonly update: (params: UpdatePresetParams) => Promise<PresetDetail>;
  /** Delete an owned preset (audits `preset.remove`), then delete those of `scriptIds` its delete left attached to
   *  nothing. Throws `PresetOperationError`
   *  (`cannot_remove_system_default`) for the system default, `PresetNotFoundError` when unowned/missing. */
  readonly remove: (params: RemovePresetParams) => Promise<void>;
  /** Replace an owned preset's config with `DEFAULT_PROMPT_CONFIG` (audits `preset.resetToDefault`); a
   *  no-op returning the row when targeting the system default (it IS the default). */
  readonly resetToDefault: (params: ResetToDefaultParams) => Promise<PresetDetail>;
  /** The generation funnel PROJECTED for one readable preset against the caller's own chat model (redesign
   *  §4.3): per-knob effective value + provenance, plus the stored-but-unhonored list. A read — no write, no
   *  audit. Throws `PresetNotFoundError` for a preset this caller can't read. */
  readonly resolveEffective: (params: ResolveEffectiveParams) => Promise<EffectivePreset>;
  /** Where this preset is bound from OUTSIDE the library — the caller's active-pick flag + the rooms
   *  whose rpg GM voice redirects to it. Gated like `get` (readable-by-this-caller or `PresetNotFoundError`);
   *  the rooms are membership-filtered by the injected resolver, never listed raw. A read — no audit. */
  readonly listUsage: (params: ListPresetUsageParams) => Promise<PresetUsageView>;
  /** Import ONE preset file, an `orb.preset` export or a SillyTavern preset with its own regex scripts — a batch of
   *  one through the SAME `ImportPresets` op the whole-profile bundle uses (additive: an equal preset is reused, a
   *  same-named different one lands beside it). Never throws for a malformed file; the outcome carries the error. */
  readonly importFile: (params: ImportPresetFileParams) => Promise<PresetImportOutcome>;
  /** One readable preset as its portable file, the bytes the backup writes for it, its attached scripts included.
   *  Throws `PresetNotFoundError` for a preset this caller can't read. */
  readonly exportFile: (params: GetPresetParams) => Promise<{ readonly filename: string; readonly fileText: string }>;
  /** What {@link PresetService.importFile} does with the same file, from its own read and a dry run of its write. */
  readonly previewFile: (params: ImportPresetFileParams) => Promise<PresetFilePreview>;
}
