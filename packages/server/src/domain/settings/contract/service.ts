// The typed API surface: the `SettingsContext` DI bundle and the `SettingsService` interface. Cross-feature
// deps arrive injected — the guard ops are type-only imports; the runtime ops wire at the entry root.

import type {
  BackgroundLibraryEntry,
  EffectiveAppConfig,
  GetAppSettingsWithOverridesOp,
  GetUserSettingsOp,
  GlobalSettingList,
  GlobalSettingView,
  IsMemoryEnabledOp,
  LoadUserSettings,
  UserSettingsView,
} from "@orb/contracts/settings";
import type { Theme } from "@orb/contracts/theme";
import type { Db } from "@orb/db";
import type { DatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type { ThemeId, UserId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import type { Clock } from "@orb/kit/time";
import type { UpdateCheck, UpstreamProbes, VersionIdentity } from "@orb/kit/version-identity";
import type { Env } from "#foundation/env/record";
import type { AuditEntry, DebugRoutesOptions } from "#foundation/observability";
import type { ScopedEgress } from "#infra/network";
import type { RequireAdmin, RequireOwner } from "#src/ports/admin.needs.ts";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { MaterializeBackgroundOp } from "#src/ports/settings.needs.ts";
import type { NewBackgroundEntryId } from "#src/ports/settings.ts";
import type {
  AddExternalBackgroundParams,
  CreateThemeParams,
  DuplicateThemeParams,
  GetThemeParams,
  ImportThemeFileParams,
  ListThemesParams,
  PromoteThemeParams,
  RemoveThemeParams,
  ResetUserConfigParams,
  UpdateAppSettingsParams,
  UpdateThemeParams,
  UpdateUserSettingsSectionParams,
} from "./params.ts";
import type { ImportThemeFileOutcome } from "./portability.ts";

/** The DI bundle every verb closes over, wired at the composition root. */
export interface SettingsContext {
  readonly db: Db;
  readonly now: Clock;
  readonly audit: SettingsServiceDeps["audit"];
  readonly requireAdmin: RequireAdmin;
  readonly requireOwner: RequireOwner;
  readonly serializeUserWrite: <T>(ownerId: UserId, run: () => Promise<T>) => Promise<T>;
  readonly newThemeId: SettingsServiceDeps["newThemeId"];
  /** The floor-merge read side, bound from the `effective-config/` subsystem at the composition root.
   *  `getEffectiveConfig` is the sync cache read; `reloadEffectiveConfig` rebuilds it. */
  readonly getEffectiveConfig: NonNullable<DebugRoutesOptions["effectiveConfig"]>;
  readonly reloadEffectiveConfig: SettingsService["reloadEffectiveConfig"];
  /** User-bus live-freshness emit: user-settings writes fire `settingsChanged`, theme verbs fire
   *  `themesChanged`, after the durable write. AppSettings/GlobalSettings are global/admin — no emit. */
  readonly emitUserEvent: EmitUserEvent;
  /** Materialize a user-pasted external background URL into an owned CAS asset. Compose-built
   *  from infra + assets.store; drives `addExternalBackground`. */
  readonly materializeBackground: MaterializeBackgroundOp<AbortSignal>;
  /** Mints the stable per-row id for a new `BackgroundLibraryEntry` (crypto uuid in prod; deterministic in tests). */
  readonly newBackgroundEntryId: NewBackgroundEntryId;
  /** This process's frozen build identity (`#foundation/version` at the root). Injected rather than imported
   *  so the update-check verdict table is drivable from a spec without a checkout on disk. */
  readonly versionIdentity: SettingsServiceDeps["versionIdentity"];
  /** ONE unauthenticated GET per release channel (main's head commit, the latest GitHub Release), wired at the
   *  composition root over the SSRF-safe egress belt. Each returns a typed refusal instead of throwing, so this
   *  domain branches on it without importing an infra error class. */
  readonly probeUpstream: UpstreamProbes;
  readonly onMemoryTurnedOn: SettingsServiceDeps["onMemoryTurnedOn"];
}

/** The env floors the effective-config resolver reads: the root's env record, with the root's auth mode and log level. */
export type SettingsEnvFloor = Pick<
  Env,
  | "AUTH_MODE"
  | "LOG_LEVEL"
  | "CORPUS_AUTOINDEX"
  | "PRIVATE_ENDPOINT_ALLOWLIST"
  | "RATE_LIMIT_AI_TURN"
  | "RATE_LIMIT_PUBLIC_IP"
  | "RATE_LIMIT_AUTHED"
  | "RATE_LIMIT_LOGIN"
>;

/** What the entry composition root supplies to stand up the domain. */
export interface SettingsServiceDeps {
  /** The resolved-config cache over the root's env floors (`createEffectiveConfigCache`). */
  readonly effectiveConfig: Pick<SettingsContext, "getEffectiveConfig" | "reloadEffectiveConfig">;
  readonly onEffectiveConfigChanged?: ((config: EffectiveAppConfig) => void) | undefined;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly audit: (entry: AuditEntry, at: number) => Promise<void>;
  readonly requireAdmin: RequireAdmin;
  readonly requireOwner: RequireOwner;
  readonly newThemeId: () => ThemeId;
  readonly emitUserEvent: EmitUserEvent;
  readonly materializeBackground: MaterializeBackgroundOp<AbortSignal>;
  readonly newBackgroundEntryId: NewBackgroundEntryId;
  readonly versionIdentity: () => VersionIdentity;
  readonly probeUpstream: UpstreamProbes;
  /** Fired after a write turns this user's memory on, so the models memory needs start downloading before its first recall. */
  readonly onMemoryTurnedOn: (ownerId: UserId) => void;
  /** Hands the resolved private-endpoint allowlist to the egress guard after every reload, boot included. The
   *  guard keeps its own copy, so a save that only rebuilt the cache would leave a host refused until a restart. */
  readonly publishPrivateEndpointAllowlist: ScopedEgress["publishPrivateEndpointAllowlist"];
}

export type SettingsAssemblyContext = DbAssemblyInput<SettingsContext>;

/** The settings API surface. UserSettings verbs scope by `principal.userId`; AppSettings verbs gate on the
 *  injected guard; the raw KV pair is admin-gated at the router. */
export interface SettingsService {
  /** Read this user's typed/defaulted UserSettings. A never-touched account reads parsed defaults with no
   *  write (`updatedAt: 0`). */
  readonly getUserSettings: GetUserSettingsOp;
  /** Deep-merge one namespace + re-validate the whole blob. Serialized per user. Inference routing is not a
   *  settings namespace: per-task selections live in connection bindings. */
  readonly updateUserSettingsSection: (params: UpdateUserSettingsSectionParams) => Promise<UserSettingsView>;
  /** Replace this user's WHOLE settings blob with the contract defaults at the current schema version, and
   *  return the re-read row. Serialized per user, audited, emits `settingsChanged`. DESTRUCTIVE — it is the
   *  ONE repair door for a `user_settings.config` that cannot be read, and the only settings
   *  write whose content does not descend from a read of the row it lands on, which is what lets it run
   *  where the intact guard refuses everything else. Scoped to `principal.userId`; it accepts no id. */
  readonly resetUserConfig: (params: ResetUserConfigParams) => Promise<UserSettingsView>;
  /** Materialize a user-pasted external image URL into an owned CAS asset and return a ready
   *  `BackgroundLibraryEntry`. A DISCRETE action — the client appends the returned entry to
   *  `appearance.backgroundLibrary` via the autosave form; NO paintable external URL is ever persisted. Throws
   *  `DomainOperationError(BACKGROUND_UNAVAILABLE_OP_CODE)` on an unreachable / non-image / too-large URL. */
  readonly addExternalBackground: (params: AddExternalBackgroundParams) => Promise<BackgroundLibraryEntry>;
  /** The lenient typed-blob loader for cross-feature callers (raw `userId`, not a gated user-facing verb). */
  readonly loadUserSettings: LoadUserSettings;
  /** Whether memory runs for a host: the host's opt-out and the admin default mode, the gate the memory sweeps and
   *  the embeddings receipt share. */
  readonly isMemoryEnabled: IsMemoryEnabledOp;

  /** WHAT THIS BOX IS — version + commit + channel + where the answer came from, frozen at boot. Deployment-global and
   *  principal-less by construction: every authed caller reads the same block, and there is no id to accept. */
  readonly getVersion: () => VersionIdentity;
  /** The MANUAL update check: one click, one unauthenticated GET of this build's channel upstream, one verdict
   *  (`up-to-date` | `behind` | `unknown` + reason). No polling, no timer, no persisted state — and nothing
   *  about this deployment is sent upstream. */
  readonly checkForUpdate: () => Promise<UpdateCheck>;

  /** Read one raw global-KV row; `null` if absent. Admin-gated at the router. */
  readonly getGlobalSetting: (key: string) => Promise<GlobalSettingView | null>;
  /** The admin pane's read-only list: the first rows of the raw global KV by key, each value cut to a preview, and the
   *  count of every row. Admin-gated at the router. */
  readonly listGlobalSettings: () => Promise<GlobalSettingList>;
  /** Upsert raw global KV; app configuration and registered tenant namespaces refuse as reserved keys. */
  readonly setGlobalSetting: (key: string, value: JsonValue) => Promise<GlobalSettingView>;

  /** Admin-only. The resolved config PLUS the raw stored overrides — the admin surface's honest
   *  floor-vs-override read (`overrides.<field>` null/absent = floor governs, a value = active override). */
  readonly getAppSettingsWithOverrides: GetAppSettingsWithOverridesOp;
  /** Admin-only; a PATCH touching an owner-box governance field additionally requires `requireOwner`.
   *  Read-merge-writes the override, then reloads the cache. */
  readonly updateAppSettings: (params: UpdateAppSettingsParams) => Promise<EffectiveAppConfig>;

  /** Sync hot-path read of the in-memory resolved cache. Before the first reload it is the env-only floor. */
  readonly getEffectiveConfig: NonNullable<DebugRoutesOptions["effectiveConfig"]>;
  /** Rebuild the cache from the stored override (boot + after every admin write). */
  readonly reloadEffectiveConfig: () => Promise<EffectiveAppConfig>;

  /** The caller's own themes plus every seed palette, as views. */
  readonly listThemes: (params: ListThemesParams) => Promise<Theme[]>;
  /** One theme readable by this owner (their own OR any seed); throws `ThemeNotFoundError`. */
  readonly getTheme: (params: GetThemeParams) => Promise<Theme>;
  /** Write a new OWNED theme from scratch. Runs `themeOverrideSchema.parse` + the css-validator at the
   *  write boundary; a taken `(ownerId, name)` throws `DomainConflictError`. */
  readonly createTheme: (params: CreateThemeParams) => Promise<Theme>;
  /** PROMOTE a character card's authored look into the library (TD door 1): values are COPIED (never
   *  referenced), projected through `cardEmbeddableSubset` so a promoted theme cannot carry a viewer-force
   *  the card could not exert, with the name DE-COLLIDED at the mint (this door derives its default name;
   *  `createTheme`'s typed conflict stays the answer for a name the user typed). */
  readonly promoteTheme: (params: PromoteThemeParams) => Promise<Theme>;
  /** Copy-to-customize: source = any readable row (own or seed) → a NEW owned row (fresh id, deep-copied
   *  `override`/`css`, name de-duped by numeric suffix under the unique index). Throws
   *  `ThemeNotFoundError` when the source isn't readable. */
  readonly duplicateTheme: (params: DuplicateThemeParams) => Promise<Theme>;
  /** Patch an OWNED theme (never a seed — `fetchOwned` can't match a NULL owner, so this 404s on a seed
   *  id). Runs the same write-boundary validation as `createTheme`. Throws `ThemeNotFoundError`. */
  readonly updateTheme: (params: UpdateThemeParams) => Promise<Theme>;
  /** Delete an OWNED theme (never a seed). Throws `ThemeNotFoundError` when unowned/missing/a seed. */
  readonly removeTheme: (params: RemoveThemeParams) => Promise<void>;
  /** The single-theme import door: an orb export, an orb backup or a raw SillyTavern theme, through the same
   *  op the bundle restore calls. Never throws for a malformed file; the refusal is what the door renders. */
  readonly importThemeFile: (params: ImportThemeFileParams) => Promise<ImportThemeFileOutcome>;
}
