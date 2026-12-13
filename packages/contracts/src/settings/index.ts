// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { CharacterId, PersonaId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import type { Theme, ThemeBackground } from "#theme";
import { themeOverrideSchema } from "#theme";
import type { VersionedParseFailure } from "#versioned-config";
import { VERSIONED_PARSE_FAILURES } from "#versioned-config";
// `@orb/contracts/settings` — the two DB-backed config tiers: per-user `UserSettings` and admin-runtime
// `AppSettings`, both built on `defineVersionedConfig`. The domain owns the verbs/resolver/serializers.

import type { Cancellation } from "@orb/kit/guards";
import { isPlainObject } from "@orb/kit/guards";
import { SCROLL_MODES } from "@orb/kit/scroll-mode";
import { z } from "zod";
import type { HtmlTrustStep } from "#chat";
import { HTML_TRUST_STEPS } from "#chat";
import type { DatabankSettings } from "#databank";
import { chunkParamsSchema, databankRetrievalSettingsSchema } from "#databank";
import type { IpCertificateSetting, Principal } from "#identity";
import { ipCertificateSettingSchema } from "#identity";
import type { ExtractionMode, MultimodalCaptionMode } from "#imagery";
import { EXTRACTION_MODES, IMAGERY_CAPTION_SLOT_IDS, IMAGERY_TEMPLATE_SLOT_IDS, MULTIMODAL_MODES } from "#imagery";
import type { ImportAnswer } from "#import";
import { attachmentQualitySchema, PROMPT_CACHE_DEPTH_CEIL } from "#inference";
import { NOTIFICATION_TYPES, parseNotificationDeliveryPrefs } from "#notifications";
import { pluginSurfaceIdSchema } from "#plugin";
import type { ProseOverrides } from "#prose";
import { proseOverridesSchema, proseOverridesViewSchema, resolveProseText } from "#prose";
import type { ProseOverride } from "#prose-slot";
import { proseOverrideFromLegacy } from "#prose-slot";
import { memoryRetrievalModeSchema } from "#search";
import { DATABANK_UPLOAD_MAX_BYTES } from "#uploads";
import { defineVersionedConfig, tolerantArray } from "#versioned-config";
import type { AppearanceSettings } from "./appearance.ts";
import { appearanceSettingsSchema } from "./appearance.ts";
import type { SettingsImportOutcome } from "./import-results.ts";

// The `appearance` section lives in its own module so the client's pre-paint boot hint can reach the
// CONTRACT's own schema object (one set of bounds, never a client copy) without composing this
// whole `UserSettings` tree and its prose tables. Ownership is unchanged — the section is settings',
// and shared appearance shapes and operations are re-exported here for `@orb/contracts/settings` consumers.
// The deep door is the exact `@orb/contracts/settings/appearance` exports entry.
export type {
  AppearanceBackgroundFit,
  AppearanceSettings,
  BackgroundLibraryEntry,
  BlurSurface,
  NewBackgroundEntryId,
  OsPreferenceMode,
} from "./appearance.ts";
export {
  APPEARANCE_BACKGROUND_FITS,
  BACKGROUND_SCRIM_DIM,
  BLUR_SURFACES,
  backgroundLibraryEntrySchema,
  mintBackgroundEntryId,
  OS_PREFERENCE_MODES,
} from "./appearance.ts";
export type { SettingsKvPort, SettingsTenantPrefix } from "./kv.ts";
export { CATALOG_SETTINGS_PREFIX, SETTINGS_TENANT_PREFIXES } from "./kv.ts";

// ════════════════════════════════════════════════════════════════════════════════════════════════════
// LogLevel — the ONE tuple (foundation/env imports it DOWN for its `z.enum`, so there is no hand-kept mirror).
// ════════════════════════════════════════════════════════════════════════════════════════════════════

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
const logLevelSchema = z.enum(LOG_LEVELS) satisfies z.ZodType<LogLevel>;

// ════════════════════════════════════════════════════════════════════════════════════════════════════
// AppSettings — the admin-runtime override tier. Every field nullable+optional (null=CLEAR).
// ════════════════════════════════════════════════════════════════════════════════════════════════════

export const APP_SETTINGS_SCHEMA_VERSION = 14;

const SCORE_FLOOR = 0;
const SCORE_CEIL = 1;

// The per-knob numeric BOUNDS — the ONE home the schema below AND the admin surface's clamp both read, so a
// clamped client value always passes the schema (no silent-wipe path: an out-of-range send fails the inner
// schema and trips memoryDefaults' `.catch(undefined)`, wiping EVERY override). `int` = integer-only;
// `min`/`max` inclusive; `max: null` = unbounded above (the count knobs — the schema places no cap on them, so
// clamping preserves the exact accepted set). `mode` (enum) + `keywordMatch` (boolean) are non-numeric.
export const MEMORY_DEFAULTS_BOUNDS = {
  blockSize: { min: 1, max: null, int: true },
  verbatimWindow: { min: 0, max: null, int: true },
  queryWindow: { min: 1, max: null, int: true },
  fanOut: { min: 1, max: null, int: true },
  maxTier: { min: 0, max: null, int: true },
  retrieveK: { min: 1, max: null, int: true },
  rerankTo: { min: 1, max: null, int: true },
  minScore: { min: SCORE_FLOOR, max: SCORE_CEIL, int: false },
} as const;
export type MemoryDefaultsBoundKey = keyof typeof MEMORY_DEFAULTS_BOUNDS;

// Build one knob's zod number from its bounds (the schema DERIVES from MEMORY_DEFAULTS_BOUNDS — never a
// re-spelled literal that could drift from the surface's clamp).
function memoryKnob(key: MemoryDefaultsBoundKey, describe: string): z.ZodOptional<z.ZodNumber> {
  const b = MEMORY_DEFAULTS_BOUNDS[key];
  const withInt = b.int ? z.int() : z.number();
  const withMin = withInt.min(b.min);
  const bounded = b.max === null ? withMin : withMin.max(b.max);
  return bounded.optional().describe(describe);
}

/** Clamp a raw numeric input for one memoryDefaults knob to its schema bounds (min/max + round-to-int),
 *  returning `null` for a non-finite input (the caller drops it). The admin surface calls this before
 *  writing so a fat-fingered value is CLAMPED to a valid one instead of sent out-of-range — which would fail
 *  the inner schema and trip `memoryDefaults.catch(undefined)`, silently wiping every override. One home for
 *  the bounds ⇒ the clamp and the schema can never disagree. */
export function clampMemoryDefault(key: MemoryDefaultsBoundKey, raw: number): number | null {
  if (!Number.isFinite(raw)) {
    return null;
  }
  const b = MEMORY_DEFAULTS_BOUNDS[key];
  const rounded = b.int ? Math.round(raw) : raw;
  const floored = Math.max(b.min, rounded);
  return b.max === null ? floored : Math.min(b.max, floored);
}

const memoryDefaultsSchema = z
  .object({
    blockSize: memoryKnob("blockSize", "Messages per tier-0 digest block (default 8; ≈3k BGE tok, under the 8192 cap)."),
    verbatimWindow: memoryKnob("verbatimWindow", "Recent messages never digested — the protect zone / seam buffer (default 8)."),
    queryWindow: memoryKnob("queryWindow", "Recent messages used as the retrieval query for mixB/mixC (default 2)."),
    mode: memoryRetrievalModeSchema
      .optional()
      .describe("off | mixA (all tier-0, chronological) | mixB (+vector retrieve) | mixC (+rerank) | tiered (consolidation bridge). Default mixC."),
    fanOut: memoryKnob("fanOut", "Tier-k digests consolidated into one tier-(k+1) digest (default 4)."),
    maxTier: memoryKnob("maxTier", "Max consolidation depth; 0 = tier-0 only (default 3)."),
    retrieveK: memoryKnob("retrieveK", "Vector candidate pool size for mixB/mixC (default 8)."),
    rerankTo: memoryKnob("rerankTo", "Digests kept after cross-encoder rerank in mixC (default 3)."),
    minScore: memoryKnob("minScore", "Minimum cosine similarity for a retrieved digest (default 0.25)."),
    keywordMatch: z.boolean().optional().describe("Also match digest keywords whole-word against recent messages (default true)."),
  })
  .strip();
export type MemoryDefaults = z.infer<typeof memoryDefaultsSchema>;

// Every knob present + non-nullable — the resolved floor shape (the server `ResolvedMemoryConfig` mirror,
// derived from `MemoryDefaults` so a new knob flows here automatically). `Required<>` alone keeps zod's
// `| undefined`, so strip it with `NonNullable`.
export type ResolvedMemoryDefaults = { [K in keyof MemoryDefaults]-?: NonNullable<MemoryDefaults[K]> };

// The baked-in memoryDefaults FLOOR — the D55 grounded numbers (every knob present),
// the ONE home for the values the schema `.describe()` strings document. The server resolver
// (domain/chat/memory/constants.ts DEFAULTS) derives from this; the admin surface reads it to show the floor
// beneath an override. Every field non-optional: this IS the floor an absent override falls through to.
export const DEFAULT_MEMORY_DEFAULTS: ResolvedMemoryDefaults = {
  blockSize: 8,
  verbatimWindow: 8,
  queryWindow: 2,
  mode: "mixC",
  fanOut: 4,
  maxTier: 3,
  retrieveK: 8,
  rerankTo: 3,
  minScore: 0.25,
  keywordMatch: true,
};

// Per-window request-cap bounds (a security control — see domain/settings/effective-config/layer.ts +
// entry/rate-limit-gate.ts). MIN keeps an admin from setting a self-locking absurd-low cap (a cap of 1/min
// would DoS the deployment); MAX keeps a fat-fingered/hostile value from being an effectively-uncapped hole.
// A value outside these bounds fails parse → the field is dropped → the resolver reads the env floor
// (fail-safe: an absurd override never LOOSENS or breaks the limiter, it falls back to the known-good floor).
export const RATE_LIMIT_CAP_MIN = 5;
const RATE_LIMIT_CAP_MAX = 100_000;
const rateLimitCap = (): z.ZodOptional<z.ZodNumber> => z.int().min(RATE_LIMIT_CAP_MIN).max(RATE_LIMIT_CAP_MAX).optional();
const rateLimitsSchema = z
  .object({
    aiTurn: rateLimitCap(),
    publicIp: rateLimitCap(),
    authed: rateLimitCap(),
    // Per-IP login-attempt cap/min (backs the auth-route throttle — brute-force + scrypt-CPU-flood guard).
    login: rateLimitCap(),
  })
  .strip();
export type RateLimits = z.infer<typeof rateLimitsSchema>;

/** Clamp a raw rate-limit cap to the schema bounds (integer, MIN..MAX), `null` for non-finite. The admin
 *  surface clamps before writing so a fat-fingered cap is corrected instead of sent out-of-range — which
 *  would fail the schema and trip `rateLimits.catch(undefined)`, silently wiping every cap override. Shares
 *  the ONE bounds home with `rateLimitsSchema`. */
export function clampRateLimit(raw: number): number | null {
  if (!Number.isFinite(raw)) {
    return null;
  }
  return Math.min(RATE_LIMIT_CAP_MAX, Math.max(RATE_LIMIT_CAP_MIN, Math.round(raw)));
}

// Image variant lossy-encoder quality (1–100, webp/jpeg) — the admin-tunable default the asset variant
// pipeline encodes at. CRITICAL: the value is folded into the variant CACHE KEY (resolve-variant), so an
// admin change yields fresh keys → regeneration, never a stale-quality variant served forever.
export const IMAGE_VARIANT_QUALITY_MIN = 1;
export const IMAGE_VARIANT_QUALITY_MAX = 100;
const imageVariantQualitySchema = (): z.ZodOptional<z.ZodNumber> => z.int().min(IMAGE_VARIANT_QUALITY_MIN).max(IMAGE_VARIANT_QUALITY_MAX).optional();

// Positive-integer millisecond durations (born-in-DB admin floors, no env): the prompt-transform per-transform
// deadline (floor 250ms) and the model-catalog success-refresh cadence (floor 24h). A value ≤0 / non-finite
// drops at parse → the floor governs.
const durationMs = (): z.ZodOptional<z.ZodNumber> => z.int().positive().optional();

// Runtime-flippable, so AppSettings rather than ENV.
export const DEFAULT_LOCAL_MULTI_USER = false;
export const DEFAULT_DISCREET_LOGIN = false;
/** The instance switch is on until an admin turns it off; each user still opts in by hatching (D362). */
export const DEFAULT_BUDDY_ENABLED = true;
/** The longest a buddy may go without its user before the host puts it to sleep, whatever the user's own idle timer
 *  says: a forgotten buddy never holds a Worker past it (D364). */
export const DEFAULT_BUDDY_IDLE_CEILING_MINUTES = 1440;
const BUDDY_IDLE_CEILING_MINUTES_MAX = 10_080;

export const MAX_IMAGE_BYTES_FLOOR = 100_000;
export const MAX_IMAGE_BYTES_CEIL = 100_000_000;
export const DEFAULT_MAX_IMAGE_BYTES = 5_000_000;

// The databank-upload override CEILING = the route belt (@orb/contracts/uploads DATABANK_UPLOAD_MAX_BYTES,
// 20 MiB). An admin override may only ever TIGHTEN below this — the schema max IS the belt so an over-belt
// value drops at parse (fail-safe: a widen attempt never loosens the route/store cap). Floor 100 KB keeps a
// fat-fingered near-zero cap from bricking every document upload.
/** The lowest Data Bank document cap an admin may set. */
export const MAX_DATABANK_BYTES_FLOOR = 100_000;
const MAX_DATABANK_BYTES_CEIL = DATABANK_UPLOAD_MAX_BYTES;

// ── Prompt-cache depth floor (findings §5) ───────────────────────────────────────────────────────────────
// HOW DEEP into a conversation the Anthropic history `cache_control` breakpoint sits, counted in ROLE
// SWITCHES from the end (`infra/providers/backends/wire/cache-control.ts` owns the axis; within-turn tool
// exchanges are transparent to it). Depth N means the newest N role groups stay OUTSIDE the cached prefix —
// at depth 2, slots 0 and 1 stay volatile.
//
// It is a FLOOR, not an override. Every turn already computes its own MINIMUM safe depth
// (`chat/assembly/shape.ts:computeHistoryBreakpoint`), which aborts outright when something mutates the
// stable prefix; this knob can only push the breakpoint DEEPER than that minimum, never shallower. A
// shallower breakpoint is not a preference, it is a guaranteed wasted cache write — the placer would pin
// bytes that change every turn — so the axis has one honest direction and `Math.max` is the whole rule.
// The floor value 0 is therefore the exact identity: `max(0, safeDepth) === safeDepth`, i.e. an unset knob
// leaves every wire body byte-identical.
//
// Ceiling 20: Anthropic's cache lookback spans ~20 blocks, so a deeper breakpoint has nothing left to find. The
// constant is the inference contract's (`PROMPT_CACHE_DEPTH_CEIL`), which also bounds a connection's own
// `promptCache.historyDepth` — the per-connection minimum this floor bounds from below.
//
// DEEPER THAN THE CONVERSATION MEANS OFF. "Only ever deeper" is not the same as "always safe": a depth a
// room's history cannot reach resolves to no row at all, so NO breakpoint is placed and that turn is not
// cached — an admin who raises this to 8 to "cache harder" turns caching off for every room shorter than
// ~9 role groups. The placer says so out loud (`provider.cache_depth_unreachable`, warn) rather than
// leaving it to be discovered on a bill.
/** The schema bound AND the born-in-DB default, deliberately the same constant: 0 = "use the turn's own
 *  computed minimum" is both the shallowest meaningful value and the shipped behavior, byte-identical. */
export const PROMPT_CACHE_MIN_DEPTH_FLOOR = 0;

// Every field `.nullable()` AS WELL AS `.optional().catch(undefined)`: null is the CLEAR sentinel.
const appSettingsShape = {
  corpusAutoindex: z.boolean().nullable().optional().catch(undefined),
  logLevel: logLevelSchema.nullable().optional().catch(undefined),
  forbidExternalMedia: z.boolean().nullable().optional().catch(undefined),
  // "Default for characters": the step an "Inherit default" character takes; a character's own step wins over it.
  // Floor `interactive`. See `@orb/contracts/chat::DeploymentRenderPolicy`.
  defaultHtmlStep: z.enum(HTML_TRUST_STEPS).nullable().optional().catch(undefined),
  memoryDefaults: memoryDefaultsSchema.nullable().optional().catch(undefined),
  rateLimits: rateLimitsSchema.nullable().optional().catch(undefined),
  // The per-image byte cap the asset store and the remote-image fetch both bound by (floor/ceiling above).
  maxImageBytes: z.int().min(MAX_IMAGE_BYTES_FLOOR).max(MAX_IMAGE_BYTES_CEIL).nullable().optional().catch(undefined),
  // Databank single-document upload cap — TIGHTEN-only (schema max = the route belt).
  maxDatabankBytes: z.int().min(MAX_DATABANK_BYTES_FLOOR).max(MAX_DATABANK_BYTES_CEIL).nullable().optional().catch(undefined),
  // The per-transform prompt-transform execution deadline (ms). Born-in-DB floor 250.
  promptTransformDeadlineMs: durationMs().nullable().optional().catch(undefined),
  // The model-catalog success-refresh cadence (ms). Born-in-DB floor 24h.
  catalogRefreshIntervalMs: durationMs().nullable().optional().catch(undefined),
  // The image-variant lossy-encoder quality (folded into the variant cache key — see resolve-variant).
  imageVariantQuality: imageVariantQualitySchema().nullable().optional().catch(undefined),
  /** GOVERNANCE: the PRIVATE-range hosts/CIDRs an `auth: endpoint` connection may dial
   *  (`127.0.0.1`, `::1`, `192.168.1.0/24`…). Per DEPLOYMENT, never per principal — the same SSRF guard with a
   *  data input. Env floor `PRIVATE_ENDPOINT_ALLOWLIST`; DB override wins; born `[127.0.0.1, ::1]` under
   *  `AUTH_MODE=single-user`, empty on a multi-user install (hosted providers only).
   *
   *  An entry MAY carry a PORT (`127.0.0.1:8703`, `[::1]:8703`, `ollama.lan:11434`) and then admits that host
   *  at those ports ONLY — the least-privilege spelling for a shared box, where a bare `127.0.0.1` also hands
   *  out `:22` and `:5432`. A port on a CIDR is refused. The NARROWER spelling wins when both are listed.
   *  ENTRY SYNTAX IS VALIDATED AT THE BELT, NOT HERE, deliberately: this field is `.catch(undefined)`, so a
   *  per-entry refinement would drop the operator's WHOLE list back to the born default over one typo. The
   *  belt (`infra/network/egress.ts::publishPrivateEndpointAllowlist`) refuses the single bad entry, keeps the
   *  rest, and logs the refusal COUNT at warn — an entry list would put the LAN topology in every boot log. */
  privateEndpointAllowlist: z.array(z.string().min(1)).nullable().optional().catch(undefined),
  localMultiUser: z.boolean().nullable().optional().catch(undefined),
  discreetLogin: z.boolean().nullable().optional().catch(undefined),
  // The instance switch for the buddy (D60). Off is the floor; off refuses a hatch.
  buddyEnabled: z.boolean().nullable().optional().catch(undefined),
  // The admin's inactivity ceiling for every buddy, in minutes.
  buddyIdleCeilingMinutes: z.int().min(1).max(BUDDY_IDLE_CEILING_MINUTES_MAX).nullable().optional().catch(undefined),
  // The owner's IP certificate choice (D275). Absent or null is off; only the share domain's verbs write it, after
  // refusing a non-public address, and every start re-checks it, because this generic door can write any shape.
  ipCertificate: ipCertificateSettingSchema.nullable().optional().catch(undefined),
  // The Anthropic prompt-cache breakpoint depth FLOOR (role switches from the end) — see above. Bounded at
  // parse: an out-of-range value drops to the floor rather than pushing a breakpoint past the lookback.
  promptCacheMinDepth: z.int().min(PROMPT_CACHE_MIN_DEPTH_FLOOR).max(PROMPT_CACHE_DEPTH_CEIL).nullable().optional().catch(undefined),
};

export const appSettingsSchema = z.object(appSettingsShape).strip();

export type AppSettings = z.infer<typeof appSettingsSchema>;

/** The owner-box governance fields: `updateAppSettings` refuses a patch that names any of them, even as a `null`
 *  clear, to anyone but the owner, and the buddy's instance settings proposals read the same tuple. */
export const APP_SETTINGS_OWNER_GATED_FIELDS = [
  "privateEndpointAllowlist",
  "localMultiUser",
  "ipCertificate",
] as const satisfies readonly (keyof AppSettings)[];

const APP_SETTINGS_LIFTS: Record<number, (config: Record<string, unknown>) => Record<string, unknown>> = {
  1: (config) => {
    const summarizer = config["memorySummarizer"];
    if (isPlainObject(summarizer) && "source" in summarizer) {
      const { source: _drop, ...rest } = summarizer;
      return { ...config, memorySummarizer: rest, schemaVersion: 2 };
    }
    return { ...config, schemaVersion: 2 };
  },
  // v2→v3: the `engineLaunch` LAUNCH-config section was purely additive/optional — no field moved or renamed.
  // Stamp the version so a v2 row stops re-running the lift chain; the absent section reads back as the env floor.
  2: (config) => ({ ...config, schemaVersion: 3 }),
  // v3→v4: the admin-tier fields (maxDatabankBytes, promptTransformDeadlineMs, catalogRefreshIntervalMs,
  // imageVariantQuality) were purely additive/optional — an absent field reads back as its floor.
  3: (config) => ({ ...config, schemaVersion: 4 }),
  // v4→v5: a stamp; no stored field changes meaning.
  4: (config) => ({ ...config, schemaVersion: 5 }),
  // v5→v6: `promptCacheMinDepth` is purely additive/optional — an absent field reads back as
  // its born-in-DB floor 0, which is the identity of the `Math.max` it feeds, so no stored blob changes
  // meaning and no wire body moves.
  5: (config) => ({ ...config, schemaVersion: 6 }),
  // v6→v7: a stamp; no stored field changes meaning.
  6: (config) => ({ ...config, schemaVersion: 7 }),
  // v7→v8: `memoryDefaults.recencyBias` is REMOVED (owner ruling). Unlike every lift
  // above this one it DELETES a stored field, so it is the only one that has to be written by hand rather than
  // stamped: measured on the real corpus, the experimental boost left the final top-three unchanged in mixC
  // and was actively WORSE at a smaller retrieveK, so the knob is retired rather than blessed with a production blend.
  //
  // The deletion is SURGICAL — the section is rebuilt minus one key, never replaced. `memoryDefaults` is an
  // admin's override blob; substituting a default for a section that failed to look right is exactly the settings-
  // wipe class, so a non-object / absent section is passed through UNTOUCHED for the schema to judge rather
  // than "repaired" here. (The final schema would strip the unknown key on its own; this lift exists so the
  // stored blob is REWRITTEN clean at the next write and so the removal is legible at the version it happened.)
  7: (config) => {
    const memoryDefaults = config["memoryDefaults"];
    if (isPlainObject(memoryDefaults) && "recencyBias" in memoryDefaults) {
      const { recencyBias: _drop, ...rest } = memoryDefaults;
      return { ...config, memoryDefaults: rest, schemaVersion: 8 };
    }
    return { ...config, schemaVersion: 8 };
  },
  // v8→v9: `ipCertificate` (D275) is purely additive/optional — an absent field reads back as off.
  8: (config) => ({ ...config, schemaVersion: 9 }),
  // v9→v10: the admin summarizer sampling override is gone (each model role picks its own preset), and the
  // engine-launch and vLLM-concurrency sections are gone with the in-server fleet. Dropping the keys rewrites
  // the stored blob clean at the next write instead of carrying unaddressable residue.
  9: (config) => {
    const { memorySummarizer: _summarizer, engineLaunch: _engineLaunch, vllmConcurrency: _vllmConcurrency, ...rest } = config;
    return { ...rest, schemaVersion: 10 };
  },
  // v10→v11: the admin import-skip list is deleted; dropping the key rewrites the stored blob clean at the next write.
  10: (config) => {
    const { importSkipCharacters: _importSkipCharacters, ...rest } = config;
    return { ...rest, schemaVersion: 11 };
  },
  // v11→v12: `trustHtml` and `allowInteractiveCards` fold into `defaultHtmlStep` (D294).
  11: (config) => {
    const { trustHtml, allowInteractiveCards, ...rest } = config;
    const step = defaultHtmlStepFromLegacy(allowInteractiveCards, trustHtml);
    return { ...rest, ...(step === undefined ? {} : { defaultHtmlStep: step }), schemaVersion: 12 };
  },
  // v12→v13: `buddyEnabled` is purely additive/optional; an absent field reads back as the default.
  12: (config) => ({ ...config, schemaVersion: 13 }),
  // v13→v14: `buddyIdleCeilingMinutes` is purely additive/optional; an absent field reads back as the default.
  13: (config) => ({ ...config, schemaVersion: 14 }),
};

/**
 * The `defaultHtmlStep` a v11 blob's two install keys meant for an inheriting character: the ceiling's own value when
 * it was set on, else the render default it fell back to. An unset or unreadable ceiling stays unset, so the floor
 * (`interactive`) keeps governing. While the ceiling was up, `trustHtml` decided only seats with no readable card,
 * which now always draw as Plain text (D294), so it carries nothing forward.
 */
function defaultHtmlStepFromLegacy(allowInteractiveCards: unknown, trustHtml: unknown): HtmlTrustStep | undefined {
  if (allowInteractiveCards === true) {
    return "interactive";
  }
  if (allowInteractiveCards !== false) {
    return;
  }
  return trustHtml === true ? "trusted" : "untrusted";
}

export const appSettingsConfig = defineVersionedConfig<AppSettings>({
  schema: appSettingsSchema,
  version: APP_SETTINGS_SCHEMA_VERSION,
  lifts: APP_SETTINGS_LIFTS,
  default: {},
});

// AppSettings stores its `schemaVersion` INSIDE the blob (no version column) — no `storedVersion` arg.
export function parseAppSettings(raw: unknown): AppSettings {
  return appSettingsConfig.parse(raw);
}

// ════════════════════════════════════════════════════════════════════════════════════════════════════
// UserSettings — the per-user tier. Namespaced; each section `.prefault({})`.
// ════════════════════════════════════════════════════════════════════════════════════════════════════

// ROUTING IS NOT IN THE SETTINGS BLOB (inference §5.3): a user's per-task picks are
// `connection_bindings` rows (`actorKind: "user"`), never `roleDefaults.<task>` leaves here, and there are no
// source lists mirroring the firewall. v8 → v9 DROPS the `routing`
// section outright (no lift, pre-launch posture).
export const USER_SETTINGS_SCHEMA_VERSION = 12;

/** How the Utility role picks its preset. Absent (`null`) is task defaults: each background task runs at its
 *  own posture with no preset params. `same-as-chat` follows the active preset; `preset` names one. */
export const ROLE_PRESET_CHOICE_KINDS = { sameAsChat: "same-as-chat", preset: "preset" } as const;
const rolePresetChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal(ROLE_PRESET_CHOICE_KINDS.sameAsChat) }),
  z.strictObject({ kind: z.literal(ROLE_PRESET_CHOICE_KINDS.preset), presetId: typeIdSchema(ID_PREFIX.preset) }),
]);
export type RolePresetChoice = z.infer<typeof rolePresetChoiceSchema>;

const SCAN_DEPTH_MIN = 1;
const SCAN_DEPTH_MAX = 200;
const SCAN_DEPTH_DEFAULT = 6;
const WI_TOKEN_BUDGET_MIN = 0;
const WI_TOKEN_BUDGET_MAX = 65_536;
const WI_TOKEN_BUDGET_DEFAULT = 1024;
const AUTO_SWIPE_MIN_LENGTH_DEFAULT = 0;
// The max auto-continue follow-ups one send issues. 0 is off; the ceiling caps a pathological spend (each round is
// a full generation). A value outside these self-heals to off. Exported because the editor's control reads them.
export const AUTO_CONTINUE_ROUNDS_OFF = 0;
export const AUTO_CONTINUE_ROUNDS_MAX = 5;
// Temporary-chat reap TTL in HOURS (the per-user reaper's cutoff). Default 24h; 1h..1yr bounds keep a
// fat-fingered value from wiping fresh temp chats or never reaping.
export const TEMP_CHAT_TTL_HOURS_MIN = 1;
export const TEMP_CHAT_TTL_HOURS_MAX = 8760;
const TEMP_CHAT_TTL_HOURS_DEFAULT = 24;
// Smooth-stream pacing (client-honored — `@orb/ui/stream` useSmoothText): the reveal rate in chars/sec, where
// 0 is off and the reveal tracks raw chunk cadence; the editor's one slider steps from Off through the rates.
// Exported because that control reads them.
export const SMOOTH_STREAM_OFF = 0;
export const SMOOTH_STREAM_CPS_MAX = 300;
export const SMOOTH_STREAM_CPS_STEP = 10;
const SMOOTH_STREAM_CPS_DEFAULT = 80;
const DUP_THRESHOLD_FLOOR = 0;
const DUP_THRESHOLD_CEIL = 1;
const COMPUTE_THEMES_K_MAX = 100;
// Cooccurrence-pass tuning (discovery `computeCooccurrence`): the max keyword pairs retained per owner + the
// hub-token cutoff fraction. Bounds mirror the runner's grounded defaults' scale (DEFAULT_MAX_PAIRS=10k,
// DEFAULT_HUB_FRACTION=0.5); a value outside these drops at parse → the runner floor governs (fail-safe).
const COOCCURRENCE_MAX_PAIRS_MIN = 100;
const COOCCURRENCE_MAX_PAIRS_MAX = 1_000_000;
const HUB_FRACTION_FLOOR = 0;
const HUB_FRACTION_CEIL = 1;

const themeSettingsSchema = z
  .object({
    // A stale or deleted theme degrades to the default palette at resolution; a malformed pointer heals to null here.
    selectedThemeId: typeIdSchema(ID_PREFIX.theme).nullable().catch(null).default(null),
  })
  .strip()
  .prefault({});

const seedsSchema = z
  .object({
    // Stale or deleted rows degrade at consumption, not at this blob boundary; a malformed pointer heals to null here.
    defaultPersonaId: typeIdSchema(ID_PREFIX.persona).nullable().catch(null).default(null),
    currentPersonaId: typeIdSchema(ID_PREFIX.persona).nullable().catch(null).default(null),
    welcomeAssistantCharacterId: typeIdSchema(ID_PREFIX.character).nullable().catch(null).default(null),
    defaultPresetId: typeIdSchema(ID_PREFIX.preset).nullable().catch(null).default(null),
    summarizePreset: rolePresetChoiceSchema.nullable().catch(null).default(null),
  })
  .strip()
  .prefault({});

const worldInfoSchema = z
  .object({
    scanDepth: z.int().min(SCAN_DEPTH_MIN).max(SCAN_DEPTH_MAX).catch(SCAN_DEPTH_DEFAULT).default(SCAN_DEPTH_DEFAULT),
    tokenBudget: z.int().min(WI_TOKEN_BUDGET_MIN).max(WI_TOKEN_BUDGET_MAX).catch(WI_TOKEN_BUDGET_DEFAULT).default(WI_TOKEN_BUDGET_DEFAULT),
  })
  .strip()
  .prefault({});

const memorySchema = z
  .object({
    enabled: z.boolean().catch(false).default(false),
  })
  .strip()
  .prefault({});

// The per-user databank tuning — the chunk params ingest uses (chunkText) + the
// retrieval params gather passes to search.documents (k/minScore/rerank) + the `{{databank}}` slot token
// budget. `chunk`/`retrieval` REUSE the `#databank` shapes (derive, never re-spell — a drift fails tsc here);
// `slotTokenBudget` is the owner-tunable form of the fixed chat-side 4096-token budget it replaced, so an
// admin/user can retune the slot's share of the turn. Every nested block `.prefault({})` so an old blob with no
// databank section reads the grounded defaults byte-identically (the memory/appearance additive-section
// precedent).
const DATABANK_SLOT_TOKEN_BUDGET_MIN = 0;
const DATABANK_SLOT_TOKEN_BUDGET_MAX = 65_536;
const DATABANK_SLOT_TOKEN_BUDGET_DEFAULT = 4096;
const databankSchema = z
  .object({
    chunk: chunkParamsSchema.prefault({}),
    retrieval: databankRetrievalSettingsSchema.prefault({}),
    slotTokenBudget: z
      .int()
      .min(DATABANK_SLOT_TOKEN_BUDGET_MIN)
      .max(DATABANK_SLOT_TOKEN_BUDGET_MAX)
      .catch(DATABANK_SLOT_TOKEN_BUDGET_DEFAULT)
      .default(DATABANK_SLOT_TOKEN_BUDGET_DEFAULT),
  })
  .strip()
  .prefault({});

// Stream-display scroll behavior (client-honored — the `@orb/ui/message-list` `scrollMode` prop).
// The axis is homed in `@orb/kit/scroll-mode` (reachable by both `contracts` and the `ui` prop, which may
// import kit ONLY); re-exported here under the settings-facing name so existing consumers keep their
// `@orb/contracts/settings` import path (D15 front-door). The wire schema below imports the tuple DOWN.
export const STREAM_SCROLL_MODES = SCROLL_MODES;

const chatSchema = z
  .object({
    attachmentQuality: attachmentQualitySchema,
    // Client-honored (composer keydown): Enter sends by default; off → Enter is a newline and ⌘/Ctrl+Enter sends.
    enterSends: z.boolean().catch(true).default(true),
    // The max auto-continue follow-ups a send issues after a length-capped reply (the bound the turn engine's
    // AUTO_CONTINUE loop reads). 0 is off, the default.
    autoContinueRounds: z.int().min(AUTO_CONTINUE_ROUNDS_OFF).max(AUTO_CONTINUE_ROUNDS_MAX).catch(AUTO_CONTINUE_ROUNDS_OFF).default(AUTO_CONTINUE_ROUNDS_OFF),
    // Bare Enter on an EMPTY composer asks for a reply: it continues an assistant tail, and on any other committed
    // tail (a fresh chat, your own message last) it generates one. The ▷ Response icon is the always-discoverable
    // equivalent; this pref only governs the keyboard shortcut. Default ON. Off ⇒ an empty Enter does nothing.
    emptyEnterReplies: z.boolean().catch(true).default(true),
    autoSwipe: z
      .object({
        enabled: z.boolean().default(false),
        minLength: z.int().nonnegative().default(AUTO_SWIPE_MIN_LENGTH_DEFAULT),
        // NO `.catch` (the versioned-config class sweep, `#versioned-config`'s header §2): a bad element
        // refuses the WHOLE settings write (loud), deliberately, rather than silently dropping a blacklist
        // entry a swipe-time comparison still needs (lossy with no on-screen signal).
        blacklist: z.array(z.string()).default([]),
      })
      .strip()
      .prefault({}),
    // The user's own stop list, applied with every preset: the turn unions it with the active preset's `params.stop`.
    // Element-wise: a non-string element costs THAT entry, not every stop string the user wrote.
    customStoppingStrings: tolerantArray(z.string(), []).default([]),
    // How long a temporary chat lives before the per-user reaper (`reapTemporaryChats`, scoped to the
    // caller's hosted chats) may delete it. Per-user because the reaper runs under the caller's principal over
    // THEIR chats. A value outside the bounds self-heals to the default.
    tempChatTtlHours: z.int().min(TEMP_CHAT_TTL_HOURS_MIN).max(TEMP_CHAT_TTL_HOURS_MAX).catch(TEMP_CHAT_TTL_HOURS_DEFAULT).default(TEMP_CHAT_TTL_HOURS_DEFAULT),
    // Client-honored (the streaming ghost's `useSmoothText` pacer). Default ON at 80 chars/sec (owner ruling): the
    // per-word fade lives on `mode="streaming"` itself, so this knob is PURELY pacing — and the "smooth is jankier"
    // objection was measured dead on that build (over-budget commits 205→55, LoAFs 18→11). 0 ⇒ raw network-chunk
    // cadence, still faded.
    smoothStreamCps: z.int().min(SMOOTH_STREAM_OFF).max(SMOOTH_STREAM_CPS_MAX).catch(SMOOTH_STREAM_CPS_DEFAULT).default(SMOOTH_STREAM_CPS_DEFAULT),
    // Client-honored (the MessageList `scrollMode`). Default `follow`: the sealed sticky-tail behavior.
    streamScrollMode: z.enum(STREAM_SCROLL_MODES).catch("follow").default("follow"),
    // Client-honored (the streaming ghost's `<ReasoningBlock>`). Default ON: the live
    // reasoning disclosure auto-collapses to the "Thought for Ns" header the instant the first answer token
    // lands. Off ⇒ the trace stays open after the answer (the reader closes it). When ON, the collapse is SNAP (no fold) so the answer prose paints at
    // its final position in one commit rather than being flung up the trace's height
    // (the measured 350–677px prose fling). Live-ghost only — a committed row already
    // mounts collapsed + host-expandable.
    reasoningAutoCollapse: z.boolean().catch(true).default(true),
    // The per-USER default for the room-level "offer choices" posture: EVERY room this user hosts that carries no
    // explicit `chatMetadata.offerChoices` follows this, read per turn — a new room and an old room whose host never
    // set it alike, so flipping it reaches both (the editor's copy says so). The room value always wins; the
    // precedence has ONE home (`resolveOfferChoices`, @orb/contracts/chat).
    // SERVER-honored, on the same `UserSettings.chat` → `ChatBehaviorInputs` FOREIGN seam `autoContinue` and
    // `customStoppingStrings` ride. Default OFF ⇒ byte-identical to a tree that never heard of the knob.
    offerChoices: z.boolean().catch(false).default(false),
    // The per-USER default for the room-level "characters can react" posture (the `react` tool's
    // attach gate). The offerChoices twin on the same FOREIGN seam. Default OFF at BOTH tiers (owner
    // requirement): an autonomous AI dropping reactions is opt-in — a host enables it per room or flips
    // this default; nothing turns it on by silence. Room value wins; ONE precedence home
    // (`resolveCharactersCanReact`, @orb/contracts/chat).
    charactersCanReact: z.boolean().catch(false).default(false),
    // The per-USER default for the room-level reaction-plane MASTER switch (pills + picker +
    // toggleReaction + the react tool + the attribution loop). Default ON, deliberately opposite its
    // sibling: reactions are a shipped surface, so this knob exists to make them disableable — a
    // default of off would silently retire a live surface. Room value wins; ONE precedence home
    // (`resolveReactionsEnabled`, @orb/contracts/chat). SERVER-honored (the verb gate + the
    // `listReactions` verdict) and client-read only to seat the host's toggle.
    reactionsEnabled: z.boolean().catch(true).default(true),
    // The VIEWER's consent to run interactive story-card scripts in this account's browsers. SERVER-honored at
    // the card-frame mint and on every serve (`entry/http/card-frame.ts`): off serves every card script-free,
    // whatever the character and the box allow. Default ON follows the box-wide default; an unreadable
    // value reads OFF, because this switch is a consent and a damaged consent must not run scripts.
    runCardScripts: z.boolean().catch(false).default(true),
  })
  .strip()
  .prefault({});

export type ChatSettings = z.infer<typeof chatSchema>;

/** Resolve the extraction instruction for a mode: the user's `prose` override ⊕ the shipped `@orb/contracts/imagery`
 *  catalog default. Unset ⇒ byte-identical to the shipped default. */
export function resolveImageryTemplate(prose: ProseOverrides, mode: ExtractionMode): string {
  return resolveProseText(IMAGERY_TEMPLATE_SLOT_IDS[mode], prose);
}

/** Resolve the multimodal caption instruction for a mode: the user's `prose` override ⊕ the shipped catalog default. */
export function resolveImageryCaption(prose: ProseOverrides, mode: MultimodalCaptionMode): string {
  return resolveProseText(IMAGERY_CAPTION_SLOT_IDS[mode], prose);
}

// Per-kind delivery choices, stored sparse: a kind the user never chose is absent and follows
// `NOTIFICATION_DELIVERY_DEFAULTS`, so a default that moves reaches everyone who never chose. A patch writes one
// kind at a time (`deepMergePlain` recurses), and `null` returns a kind to its default (the parse drops it).
/** The settings keys that hold an override map: a sparse record whose entries have no default of their own, keyed by a
 *  closed tuple. A settings leaf may bind one entry of such a map, and only a member of its tuple. */
export const SETTINGS_OVERRIDE_MAP_ENTRIES = {
  "notifications.delivery": NOTIFICATION_TYPES,
} as const satisfies Readonly<Record<string, readonly string[]>>;

const notificationsSchema = z
  .object({
    delivery: z.record(z.string(), z.unknown()).transform(parseNotificationDeliveryPrefs).catch({}).default({}),
  })
  .strip()
  .prefault({});

const personaSchema = z
  .object({
    showNotifications: z.boolean().catch(true).default(true),
  })
  .strip()
  .prefault({});

/** The idle timer a user who set none has: minutes without them before their buddy sleeps. */
export const BUDDY_IDLE_MINUTES_DEFAULT = 60;
/** The shortest idle timer a user may set. */
export const BUDDY_IDLE_MINUTES_MIN = 1;
/** The longest idle timer a user may set; past a day only "never" is longer. */
export const BUDDY_IDLE_MINUTES_MAX = 1440;

/** How many times the hatch prompt asks a user who answers "Not now" before it stops asking on its own. */
export const BUDDY_HATCH_PROMPT_ASKS_MAX = 3;
/** The hatch prompt's answer for a user who chose "Don't ask again". */
export const BUDDY_HATCH_PROMPT_NEVER = "never";

/** The Den's rooms. Each stat has one (`BUDDY_STAT_ROOM`); `hearth` belongs to a familiar whose strongest stats tie. */
export const BUDDY_DEN_ROOMS = ["hearth", "library", "stage", "garden", "playroom", "studio"] as const;
export type BuddyDenRoom = (typeof BUDDY_DEN_ROOMS)[number];
/** The Den room choice that follows the familiar's strongest stat. */
export const BUDDY_DEN_ROOM_AUTO = "auto";

// The buddy's per-user settings. `idleMinutes` is the user's sleep timer, or "never" to leave only the admin's ceiling.
// `hatchPrompt` counts the user's "Not now" answers to the hatch prompt, or is "never" once they silence it (D362).
// `denRoom` is the room the user picked for the Den, or "auto" to follow the familiar's strongest stat. `reactions` off
// stops the familiar's reaction lines; mood and growth still move. `preset` is the preset its turns take their
// generation knobs from (`null` = the loop's own defaults), resolved through the same fold a chat turn uses. It
// is additive with its own default, so an older blob reads the field back as `null` and no lift is owed; the version
// moves only with the table rebuild a bump requires.
const buddySettingsSchema = z
  .object({
    preset: rolePresetChoiceSchema.nullable().catch(null).default(null),
    denRoom: z
      .union([z.literal(BUDDY_DEN_ROOM_AUTO), z.enum(BUDDY_DEN_ROOMS)])
      .catch(BUDDY_DEN_ROOM_AUTO)
      .default(BUDDY_DEN_ROOM_AUTO),
    idleMinutes: z
      .union([z.int().min(BUDDY_IDLE_MINUTES_MIN).max(BUDDY_IDLE_MINUTES_MAX), z.literal("never")])
      .catch(BUDDY_IDLE_MINUTES_DEFAULT)
      .default(BUDDY_IDLE_MINUTES_DEFAULT),
    hatchPrompt: z
      .union([z.int().min(0).max(BUDDY_HATCH_PROMPT_ASKS_MAX), z.literal(BUDDY_HATCH_PROMPT_NEVER)])
      .catch(0)
      .default(0),
    reactions: z.boolean().catch(true).default(true),
  })
  .strip()
  .prefault({});

const workloadsSchema = z
  .object({
    dupThreshold: z.number().min(DUP_THRESHOLD_FLOOR).max(DUP_THRESHOLD_CEIL).optional().catch(undefined),
    computeThemesK: z.int().positive().max(COMPUTE_THEMES_K_MAX).optional().catch(undefined),
    maxPairs: z.int().min(COOCCURRENCE_MAX_PAIRS_MIN).max(COOCCURRENCE_MAX_PAIRS_MAX).optional().catch(undefined),
    hubFraction: z.number().min(HUB_FRACTION_FLOOR).max(HUB_FRACTION_CEIL).optional().catch(undefined),
  })
  .strip()
  .prefault({});

const onboardingSchema = z
  .object({
    // The first-run character latch: the user seed (`entry/boot/seed-user-content.ts`, D263) reads it once,
    // on an account's first ledger pass, to record the shipped characters as already given. Nothing writes it.
    defaultCharactersSeeded: z.boolean().catch(false).default(false),
    defaultPersonaSeeded: z.boolean().catch(false).default(false),
    // The ten bundled SCENE PLATES (`domain/settings/seeder/backgrounds.ts`) — its OWN latch, deliberately
    // not folded into `defaultCharactersSeeded` even though the plates are the default cards' scenes: the
    // library is the user's to curate, so deleting every plate must be respected independently of deleting
    // a card, and clearing this alone re-lays the plates onto a library that already has the pack. There is
    // no pack-version twin: a plate is CONTENT-ADDRESSED, so a re-seed is a hash lookup that appends only
    // what is genuinely missing — the stamp a card pack needs to know what to re-dress has no analogue.
    defaultBackgroundsSeeded: z.boolean().catch(false).default(false),
    // The SHOWCASE PLUGIN examples (`entry/boot/seed-example-plugins.ts`) — its OWN latch: the examples are installed (disabled, ungranted) per user, and this flag is
    // also the DELETION-RESPECT guard. A user who uninstalls an example must not find it back on their next
    // request. It gates the INSTALL half only; the upgrade half below runs on every pass, because a latch
    // that meant "never look at these rows again" is exactly what kept improvements from existing installs.
    examplePluginsSeeded: z.boolean().catch(false).default(false),
    // WHAT WE LAST WROTE, per showcase slug: `{ "card-atlas": "1.1.0", … }`. The auto-upgrade oracle
    // (owner-ruled, arm (a)), and the thing that makes "has the user taken this plugin over?"
    // answerable at all.
    //
    // THIS IS NOT A PACK-VERSION COUNTER AND NOT A RELEASE CHANNEL. The release channel is the
    // shipped manifest's `version` read straight off the bundle (`@orb/showcase-plugins`'s
    // `readShowcaseManifest`) plus the REAL `upgrade` verb, whose own wall is what keeps the upgrade
    // from happening behind anyone's back (widened reach lands the row DISABLED with a standing re-consent,
    // the grant carried forward is the intersection, and a plugin the user turned off stays off). What this
    // map records is PROVENANCE: the version this system itself last installed, so the seeder can tell an
    // untouched copy of its own gift from one the user has since replaced.
    //
    // DIVERGENCE IS A VERSION MISMATCH, which is the plugin domain's OWN existing oracle rather than a new
    // idea — `domain/plugin/verbs/uninstall-for-all-users.ts` already skips a recipient whose
    // `row.version !== record.version` as `version-diverged`, reasoning that they have taken the plugin over.
    // Same rule here, same word. A slug ABSENT from this map on a row that is nonetheless installed is the
    // backfill arm and is adopted as ours (see the seeder's header for why that is the safe arm
    // pre-launch); the arm self-retires, because the first pass records every held slug.
    //
    // `.catch({})` on purpose, like every latch here: a settings blob that comes back at schema defaults
    // costs at most one redundant upgrade pass that the version compare then finds nothing to do in.
    seededPluginVersions: z.record(z.string(), z.string()).catch({}).default({}),
    // The SERVER-WIDE published plugin set (D147 clause (d)) applied to THIS user — its own latch, distinct
    // from `examplePluginsSeeded` because the two carry different content from different authors: the examples
    // ship with the build, the distributed set is whatever this deployment's admin published. A fan-out reaches
    // every user who existed when it ran, so this latch exists for the users created AFTER one — and, exactly
    // like its siblings, it is the DELETION-RESPECT guard: a user who uninstalls a distributed plugin must not
    // find it back on their next request.
    distributedPluginsApplied: z.boolean().catch(false).default(false),
  })
  .strip()
  .prefault({});

const profileSchema = z
  .object({
    // Plugins whose chat panels this user hid, in every room. Element-wise: one stale element costs itself only.
    hiddenChatPluginIds: tolerantArray(typeIdSchema(ID_PREFIX.plugin), []).default([]),
    sidecarChatPluginSurfaces: tolerantArray(z.object({ pluginId: typeIdSchema(ID_PREFIX.plugin), surfaceId: pluginSurfaceIdSchema }).strip(), []).default([]),
    // The inline plugin flank is collapsed: the header icon folds the column away so the transcript takes its width.
    flankCollapsed: z.boolean().catch(false).default(false),
  })
  .strip()
  .prefault({});

export const userSettingsSchema = z
  .object({
    // The DB also pins a `user_settings.schemaVersion` COLUMN (`storedVersion`), which BEATS this in-blob
    // value so a client can't spoof past a lift.
    schemaVersion: z.int().positive().default(USER_SETTINGS_SCHEMA_VERSION),
    seeds: seedsSchema,
    worldInfo: worldInfoSchema,
    memory: memorySchema,
    databank: databankSchema,
    chat: chatSchema,
    // The per-USER prose-slot overrides (`home: "user"` slots only), the image-prompt instructions included. Keyed
    // by the closed `ProseSlotId` vocabulary, so a RETIRED slot id in a stored blob is stripped at the parse seam
    // rather than failing the whole section. Empty ⇒ every slot resolves to its shipped default, byte-identical.
    prose: proseOverridesSchema,
    persona: personaSchema,
    notifications: notificationsSchema,
    onboarding: onboardingSchema,
    workloads: workloadsSchema,
    buddy: buddySettingsSchema,
    profile: profileSchema,
    appearance: appearanceSettingsSchema,
    theme: themeSettingsSchema,
  })
  .strip();

export type UserSettings = z.infer<typeof userSettingsSchema>;

/** D259 — the params of a sign-up joiner's first settings row, unexecuted: the defaults with both persona pointers
 *  aimed at the persona chat's signup batch created. It writes only where the statement before it changed a row. */
export interface JoinerSettingsStatementParams {
  readonly ownerId: UserId;
  readonly personaId: PersonaId;
}

/** Read one user's stored settings, defaults filled. */
export type LoadUserSettings = (userId: UserId) => Promise<UserSettings>;

/** The object-valued namespaces a section-patch can target (`updateUserSettingsSection`). */
export const USER_SETTINGS_SECTIONS = [
  "seeds",
  "worldInfo",
  "memory",
  "databank",
  "chat",
  // The section tuple is the EDITOR's door, so a member exists only beside the writer that writes it
  // (D107 arm B — a member registered ahead of its writer is a dead switch). The
  // writer is the chat-owned `prose-settings` contribution at the `chat-behavior` anchor; it patches ONE
  // slot-id key at a time (a blank field sends the leaf `null` = back to the shipped default).
  "prose",
  "persona",
  "notifications",
  "onboarding",
  "workloads",
  // The buddy's settings; the writers are the Den's sleep row (settings catalog `buddy.idleMinutes`) and the hatch prompt.
  "buddy",
  "profile",
  "appearance",
  "theme",
] as const;
export type UserSettingsSection = (typeof USER_SETTINGS_SECTIONS)[number];

/** The id pointers a section patch may write, parsed strictly; `null` for a section that holds no pointer. The stored blob's read stays lenient and heals a
 *  malformed pointer to null; a write that carries one is refused instead, so a bad id is never stored as "unset". */
export const USER_SETTINGS_POINTER_WRITES: Readonly<Record<UserSettingsSection, z.ZodType | null>> = {
  // Loose: the patch carries the section's other keys, which the whole-blob parse judges.
  seeds: z.looseObject({
    defaultPersonaId: typeIdSchema(ID_PREFIX.persona).nullable().optional(),
    currentPersonaId: typeIdSchema(ID_PREFIX.persona).nullable().optional(),
    welcomeAssistantCharacterId: typeIdSchema(ID_PREFIX.character).nullable().optional(),
    defaultPresetId: typeIdSchema(ID_PREFIX.preset).nullable().optional(),
    summarizePreset: rolePresetChoiceSchema.nullable().optional(),
  }),
  theme: z.looseObject({ selectedThemeId: typeIdSchema(ID_PREFIX.theme).nullable().optional() }),
  appearance: z.looseObject({ backgroundAssetId: z.union([typeIdSchema(ID_PREFIX.asset), z.literal("")]).optional() }),
  // The familiar's build preset: a malformed id is refused at the write door, never healed to `null`.
  buddy: z.looseObject({ preset: rolePresetChoiceSchema.nullable().optional() }),
  worldInfo: null,
  memory: null,
  databank: null,
  chat: null,
  prose: null,
  persona: null,
  notifications: null,
  onboarding: null,
  workloads: null,
  profile: null,
};

export const DEFAULT_USER_SETTINGS: UserSettings = userSettingsSchema.parse({});

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = DEFAULT_USER_SETTINGS.appearance;

export const DEFAULT_CHAT_SETTINGS: ChatSettings = DEFAULT_USER_SETTINGS.chat;

/** The v10→v11 `chat` section: the empty-Enter pair folds into one switch (both on keeps it on; any off turns it
 *  off, the conservative reading of a user who disabled half of it), auto-continue's switch folds into its round count
 *  (0 is off), the smooth-stream switch folds into its rate (0 is off), and `autoSwipe.maxRetries` goes: nothing ever
 *  wrote it. A non-object section passes through for the schema to judge. */
function liftChatCleanup(chat: unknown): unknown {
  if (!isPlainObject(chat)) {
    return chat;
  }
  const { continueOnSend, generateOnEmptySend, autoContinue, smoothStream, autoSwipe, ...rest } = chat;
  const lifted: Record<string, unknown> = { ...rest };
  if (continueOnSend !== undefined || generateOnEmptySend !== undefined) {
    lifted["emptyEnterReplies"] = continueOnSend !== false && generateOnEmptySend !== false;
  }
  if (autoContinue !== true) {
    lifted["autoContinueRounds"] = AUTO_CONTINUE_ROUNDS_OFF;
  } else if (rest["autoContinueRounds"] === undefined) {
    lifted["autoContinueRounds"] = LEGACY_AUTO_CONTINUE_ROUNDS;
  }
  if (smoothStream === false) {
    lifted["smoothStreamCps"] = SMOOTH_STREAM_OFF;
  }
  if (isPlainObject(autoSwipe)) {
    const { maxRetries: _maxRetries, ...swipe } = autoSwipe;
    lifted["autoSwipe"] = swipe;
  } else if (autoSwipe !== undefined) {
    lifted["autoSwipe"] = autoSwipe;
  }
  return lifted;
}

/** The v10→v11 `appearance` section: knobs that became derived leave (speaker name size from message size,
 *  paragraph spacing from line height, the scrim from the contrast floor, the prose halo from the background, the
 *  glass radius from its token); the `glow` look keeps its depth as `ramp`; and an app-side "reduce transparency"
 *  that was forced on becomes glass off, because the glass control is now the one transparency choice. */
function liftAppearanceCleanup(appearance: unknown): unknown {
  if (!isPlainObject(appearance)) {
    return appearance;
  }
  const {
    readingNameScale: _nameScale,
    readingParagraphSpacing: _paragraphSpacing,
    backgroundDim: _dim,
    shadowEffects: _shadow,
    blurStrength: _blurStrength,
    reducedTransparency,
    ...rest
  } = appearance;
  const lifted: Record<string, unknown> = { ...rest };
  if (lifted["elevation"] === "glow") {
    lifted["elevation"] = "ramp";
  }
  if (reducedTransparency === "on") {
    lifted["blurSurfaces"] = [];
  }
  if (reducedTransparency === "off") {
    lifted["followSystemTransparency"] = false;
  }
  return lifted;
}

/** The v10→v11 image-prompt move: each `imagery.templates.<mode>` and `imagery.captions.<mode>` string becomes the
 *  `prose` override of its slot, stamped at the first slot version as the legacy adapter stamped it, so its stale
 *  signal reads exactly as before. An override the `prose` blob already holds for the slot wins. */
function liftImageryIntoProse(imagery: unknown, prose: unknown): unknown {
  const group = isPlainObject(imagery) ? imagery : {};
  const moved = {
    ...legacyImageryOverrides(group["templates"], EXTRACTION_MODES, IMAGERY_TEMPLATE_SLOT_IDS),
    ...legacyImageryOverrides(group["captions"], MULTIMODAL_MODES, IMAGERY_CAPTION_SLOT_IDS),
  };
  if (Object.keys(moved).length === 0) {
    return prose;
  }
  return isPlainObject(prose) ? { ...moved, ...prose } : moved;
}

/** One stored imagery group's string overrides, re-keyed by their prose slot ids. */
function legacyImageryOverrides<Mode extends string>(
  group: unknown,
  modes: readonly Mode[],
  slotIds: Readonly<Record<Mode, string>>,
): Record<string, ProseOverride> {
  const moved: Record<string, ProseOverride> = {};
  for (const mode of modes) {
    const text = isPlainObject(group) ? group[mode] : undefined;
    const override = typeof text === "string" ? proseOverrideFromLegacy(text) : undefined;
    if (override !== undefined) {
      moved[slotIds[mode]] = override;
    }
  }
  return moved;
}

// The v10 round count an enabled auto-continue ran when no count was stored.
const LEGACY_AUTO_CONTINUE_ROUNDS = 1;

/** v10→v11 (see the lift table): `groupDefaults` and `library` leave, `imagery` moves into `prose`, and the chat and
 *  appearance sections fold their merged pairs. Every section is rebuilt minus its retired keys, never replaced. */
function liftSettingsCleanup(c: Record<string, unknown>): Record<string, unknown> {
  const { groupDefaults: _groupDefaults, library: _library, imagery, prose, chat, appearance, ...rest } = c;
  const lifted: Record<string, unknown> = { ...rest };
  const movedProse = liftImageryIntoProse(imagery, prose);
  if (movedProse !== undefined) {
    lifted["prose"] = movedProse;
  }
  if (chat !== undefined) {
    lifted["chat"] = liftChatCleanup(chat);
  }
  if (appearance !== undefined) {
    lifted["appearance"] = liftAppearanceCleanup(appearance);
  }
  return lifted;
}

const USER_SETTINGS_LIFTS: Record<number, (config: Record<string, unknown>) => Record<string, unknown>> = {
  1: (c) => {
    const chat: Record<string, unknown> = {};
    if (c["defaultApi"] !== undefined && c["defaultApi"] !== null) {
      chat["api"] = c["defaultApi"];
    }
    if (c["defaultSource"] !== undefined && c["defaultSource"] !== null) {
      chat["source"] = c["defaultSource"];
    }
    if (c["defaultModel"] !== undefined && c["defaultModel"] !== null) {
      chat["model"] = c["defaultModel"];
    }
    return {
      schemaVersion: USER_SETTINGS_SCHEMA_VERSION,
      seeds: { defaultPersonaId: c["defaultPersonaId"] ?? null },
      worldInfo: {
        ...(c["wiScanDepth"] !== undefined ? { scanDepth: c["wiScanDepth"] } : {}),
        ...(c["wiTokenBudget"] !== undefined ? { tokenBudget: c["wiTokenBudget"] } : {}),
      },
      memory: { enabled: c["memoryEnabled"] ?? false },
      regexScripts: c["regexScripts"] ?? [],
      workloads: c["workloadDefaults"] ?? {},
      profile: c["profile"] ?? {},
    };
  },
  // v2→v3: the owner-global regex library moved from the top-level `regexScripts` array into its own
  // `regex: { scripts }` object section, so the section-update machinery can address it. Preserve every
  // other namespace untouched; carry any stored scripts across; drop the retired top-level key.
  2: (c) => {
    const { regexScripts, ...rest } = c;
    return { ...rest, regex: { scripts: Array.isArray(regexScripts) ? regexScripts : [] } };
  },
  // v3→v4: mint a stable per-ROW `entryId` on every `appearance.backgroundLibrary` entry — a
  // content-addressed `assetId` is shared by byte-identical uploads, so keying rows on it collided. The
  // backfill is DETERMINISTIC (`${assetId}:${index}`, not a random uuid) so it is stable across the repeated
  // reads that re-run this lift until the first v4 write stamps the storedVersion column — a random mint would
  // hand a different key out on every read. Idempotent: an entry already carrying an `entryId` keeps it.
  3: (c) => {
    const appearance = c["appearance"];
    if (!isPlainObject(appearance)) {
      return c;
    }
    const library = appearance["backgroundLibrary"];
    if (!Array.isArray(library)) {
      return c;
    }
    const backgroundLibrary = library.map((entry: unknown, index: number) => {
      if (!isPlainObject(entry)) {
        return entry;
      }
      const existing = entry["entryId"];
      if (typeof existing === "string" && existing.length > 0) {
        return entry;
      }
      const entryPrefix = typeof entry["assetId"] === "string" ? entry["assetId"] : "bg";
      return { ...entry, entryId: `${entryPrefix}:${index}` };
    });
    return { ...c, appearance: { ...appearance, backgroundLibrary } };
  },
  // v4→v5: the `databank` section (chunk/retrieval/slotTokenBudget) is purely ADDITIVE — an old blob has no
  // databank key, which reads back as the `.prefault({})` grounded defaults.
  // Nothing to move; carry every namespace through untouched (the section's absence IS its default).
  4: (c) => ({ ...c }),
  // v5→v6: the `imagery` section (per-mode prompt-template/caption overrides) is purely ADDITIVE —
  // an old blob has no imagery key, which reads back as `.prefault({})` (every override absent ⇒ the shipped
  // `@orb/contracts/imagery` catalog default, byte-identical). Carry every namespace through untouched.
  5: (c) => ({ ...c }),
  // v6→v7: the `prose` section (the app-tier prose-slot overrides) is purely ADDITIVE. An old
  // blob has no prose key, which reads back as `.prefault({})` ⇒ every slot resolves to its shipped default,
  // byte-identical to a blob that never carried the section. Carry every namespace through untouched (the v4→v5/v5→v6 shape).
  6: (c) => ({ ...c }),
  // v7→v8: the `regex` section is DELETED (D121-E). The owner-global script library is not an
  // embedded blob — it is `regex_scripts` rows attached through `global_regex_scripts`. A LIFT-TO-DROP and
  // not a silent strip, because the section tuple (`USER_SETTINGS_SECTIONS`) is the section-patch door: a
  // stored `regex` key would otherwise survive as an unaddressable orphan in the blob. NO-LEGACY — the
  // scripts are NOT migrated (the owner re-enters them by hand).
  7: (c) => {
    const { regex: _retiredLibrary, ...rest } = c;
    return rest;
  },
  // v8→v9 (§13): `routing.roleDefaults` LEAVES the blob — per-task picks are
  // `connection_bindings` rows now; the old leaves are dropped, never lifted (pre-launch).
  8: (c) => {
    const { routing: _dropped, ...rest } = c;
    return rest;
  },
  // v9→v10: `seeds.summarizePreset` is additive; an absent field reads back as task defaults.
  9: (c) => ({ ...c }),
  // v10→v11: the settings cleanup. Dead and duplicate knobs leave the blob and merged pairs fold into their one key,
  // so the stored blob is rewritten clean at the next write instead of carrying keys no reader or editor addresses.
  10: liftSettingsCleanup,
  // v11→v12: the `buddy` section is purely ADDITIVE. An old blob has no buddy key, which reads back as `.prefault({})`,
  // the default idle timer. Carry every namespace through untouched.
  11: (c) => ({ ...c }),
};

export const userSettingsConfig = defineVersionedConfig<UserSettings>({
  schema: userSettingsSchema,
  version: USER_SETTINGS_SCHEMA_VERSION,
  lifts: USER_SETTINGS_LIFTS,
  default: DEFAULT_USER_SETTINGS,
});

/** `storedVersion` (the column) BEATS the in-blob probe, preventing lifts from re-running on every read. */
export function parseUserSettings(raw: unknown, storedVersion?: number): UserSettings {
  return userSettingsConfig.parse(raw, storedVersion);
}

// ════════════════════════════════════════════════════════════════════════════════════════════════════
// EffectiveAppConfig — the RESOLVED runtime config (env floor ⊕ stored override), every field present.
// Produced only by the domain resolver; the client and server hot paths read it.
// ════════════════════════════════════════════════════════════════════════════════════════════════════

export interface ResolvedRateLimits {
  aiTurn: number;
  publicIp: number;
  authed: number;
  login: number;
}

export interface EffectiveAppConfig {
  corpusAutoindex: boolean;
  logLevel: LogLevel;
  forbidExternalMedia: boolean;
  defaultHtmlStep: HtmlTrustStep;
  memoryDefaults: MemoryDefaults;
  rateLimits: ResolvedRateLimits;
  privateEndpointAllowlist: string[];
  localMultiUser: boolean;
  discreetLogin: boolean;
  buddyEnabled: boolean;
  buddyIdleCeilingMinutes: number;
  /** Null is off: no certificate is asked for and no https listener opens. */
  ipCertificate: IpCertificateSetting | null;
  maxImageBytes: number;
  maxDatabankBytes: number;
  promptTransformDeadlineMs: number;
  catalogRefreshIntervalMs: number;
  imageVariantQuality: number;
  promptCacheMinDepth: number;
}

/** The admin-surface read for AppSettings: the RESOLVED config (floor ⊕ override, every field present) PLUS
 *  the raw STORED overrides (every field `null`/absent = the floor governs, a value = an active override).
 *  The pane needs BOTH to render honestly — which fields are actively overridden vs on the floor, and to
 *  offer a real "clear override" (write the `null` sentinel). */
export interface AppSettingsView {
  readonly resolved: EffectiveAppConfig;
  readonly overrides: AppSettings;
}

/** A never-touched account reads defaults and no row is written. */
export interface UserSettingsView {
  config: UserSettings;
  /**
   * WHY THE `config` ABOVE MAY NOT BE THIS USER'S — `null` ⇒ the stored blob was read faithfully
   * (and, for a never-written account, there is nothing to fail to read: absence is not corruption);
   * a failure kind ⇒ `config` is a STAND-IN and every settings write derived from it is refused with
   * `stored_config_unreadable` (`#primitives/stored-config`, the intact guard).
   *
   * Projected from the SAME `userSettingsConfig.parseOutcome(row.config, row.schemaVersion)` call
   * `writeUserConfig` makes, so the state a settings pane renders cannot disagree with the refusal its
   * save would produce. The KIND crosses because the repairs differ: a `version-from-future` blob is
   * intact data an older build cannot represent, the rest is corruption. Leak-free — a verdict about the
   * blob, never its contents.
   */
  configUnreadable: VersionedParseFailure | null;
}

/** Whether this viewer consents to card and styled-reply scripts. `chat.runCardScripts` is a consent, so a stand-in for
 *  a blob that could not be read faithfully is not this viewer's answer and reads as no (D294). The card-frame route and
 *  the client's script notice both read the consent here. */
export function viewerRunsCardScripts(view: Pick<UserSettingsView, "config" | "configUnreadable">): boolean {
  return view.configUnreadable === null && view.config.chat.runCardScripts;
}

export interface GlobalSettingView {
  key: string;
  value: JsonValue;
  updatedAt: number;
}

/** The most rows one global-settings list read returns; `total` says how many exist past it. */
export const GLOBAL_SETTINGS_LIST_LIMIT = 100;
/** How many characters of a stored value's JSON text a list row carries; a longer value is cut and marked. */
export const GLOBAL_SETTING_VALUE_PREVIEW_CHARS = 160;

export interface GlobalSettingListRow {
  key: string;
  valuePreview: string;
  valueTruncated: boolean;
  updatedAt: number;
}
export interface GlobalSettingList {
  rows: GlobalSettingListRow[];
  total: number;
}
export const globalSettingListSchema = z.strictObject({
  rows: z.array(
    z.strictObject({ key: z.string(), valuePreview: z.string(), valueTruncated: z.boolean(), updatedAt: z.number() }) satisfies z.ZodType<GlobalSettingListRow>,
  ),
  total: z.int().nonnegative(),
}) satisfies z.ZodType<GlobalSettingList>;

const resolvedRateLimitsSchema = z.strictObject({
  aiTurn: z.number(),
  publicIp: z.number(),
  authed: z.number(),
  login: z.number(),
}) satisfies z.ZodType<ResolvedRateLimits>;
export const effectiveAppConfigSchema = z.strictObject({
  corpusAutoindex: z.boolean(),
  logLevel: logLevelSchema,
  forbidExternalMedia: z.boolean(),
  defaultHtmlStep: z.enum(HTML_TRUST_STEPS),
  memoryDefaults: memoryDefaultsSchema.strict(),
  rateLimits: resolvedRateLimitsSchema,
  privateEndpointAllowlist: z.array(z.string()),
  localMultiUser: z.boolean(),
  discreetLogin: z.boolean(),
  buddyEnabled: z.boolean(),
  buddyIdleCeilingMinutes: z.int().positive(),
  ipCertificate: ipCertificateSettingSchema.nullable(),
  maxImageBytes: z.number(),
  maxDatabankBytes: z.number(),
  promptTransformDeadlineMs: z.number(),
  catalogRefreshIntervalMs: z.number(),
  imageVariantQuality: z.number(),
  promptCacheMinDepth: z.number(),
}) satisfies z.ZodType<EffectiveAppConfig>;

/** The live effective-config read: settings owns it, and the debug routes and the embeddings indexer consume it. */
export type GetEffectiveConfigOp = () => EffectiveAppConfig;
// Read producers already normalize configuration; wire envelopes reject typed additions without re-healing objects.
const appSettingsOutputSchema = appSettingsSchema.strict().extend({
  memoryDefaults: memoryDefaultsSchema.strict().nullable().optional(),
  rateLimits: rateLimitsSchema.strict().nullable().optional(),
});
const userSettingsOutputSchema = userSettingsSchema.strict().extend({
  prose: proseOverridesViewSchema,
  seeds: seedsSchema.unwrap().strict(),
  worldInfo: worldInfoSchema.unwrap().strict(),
  memory: memorySchema.unwrap().strict(),
  databank: databankSchema.unwrap().strict().extend({
    chunk: databankSchema.unwrap().shape.chunk.unwrap().strict(),
    retrieval: databankSchema.unwrap().shape.retrieval.unwrap().strict(),
  }),
  chat: chatSchema.unwrap().strict().extend({
    autoSwipe: chatSchema.unwrap().shape.autoSwipe.unwrap().strict(),
    attachmentQuality: attachmentQualitySchema.unwrap().strict(),
  }),
  persona: personaSchema.unwrap().strict(),
  notifications: notificationsSchema.unwrap().strict(),
  onboarding: onboardingSchema.unwrap().strict(),
  workloads: workloadsSchema.unwrap().strict(),
  buddy: buddySettingsSchema.unwrap().strict(),
  profile: profileSchema.unwrap().strict(),
  appearance: appearanceSettingsSchema.unwrap().strict(),
  theme: themeSettingsSchema.unwrap().strict(),
}) satisfies z.ZodType<UserSettings>;
export const appSettingsViewSchema = z.strictObject({
  resolved: effectiveAppConfigSchema,
  overrides: appSettingsOutputSchema,
}) satisfies z.ZodType<AppSettingsView>;

export const userSettingsViewSchema: z.ZodType<UserSettingsView> = z.strictObject({
  config: userSettingsOutputSchema,
  configUnreadable: z.enum(VERSIONED_PARSE_FAILURES).nullable(),
});
export const themeViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.theme),
  name: z.string(),
  override: themeOverrideSchema,
  css: z.string().nullable(),
  isSeed: z.boolean(),
  isDefault: z.boolean(),
  updatedAt: z.number(),
}) satisfies z.ZodType<Theme>;

export type { ImportedAppearance, ImportedAppearanceOutcome, ImportedThemeLanding, SettingsImportOutcome } from "./import-results.ts";

/** A signed-in actor reading their own settings; the verb scopes by `principal.userId`. */
interface GetUserSettingsParams {
  readonly principal: Principal;
}

/** Admin-only read of the app-wide settings; the verb gates on `principal`. */
export interface GetAppSettingsParams {
  readonly principal: Principal;
}

export type GetUserSettingsOp = (params: GetUserSettingsParams) => Promise<UserSettingsView>;

export type GetAppSettingsWithOverridesOp = (params: GetAppSettingsParams) => Promise<AppSettingsView>;

/** One owner's databank settings, defaults filled. */
export type GetDatabankSettingsOp = (ownerId: UserId) => Promise<DatabankSettings>;

/** The sync read of the owner's IP-certificate choice from the resolved cache; `null` is off. */
export type CertificateSettingOp = () => EffectiveAppConfig["ipCertificate"];

/** Persist the owner's IP-certificate choice; `null` turns it off. */
export type SaveCertificateSettingOp = (principal: Principal, setting: EffectiveAppConfig["ipCertificate"]) => Promise<void>;

/** Points `seeds.welcomeAssistantCharacterId` at the seeded welcome card, when it is still unset. */
export type MarkWelcomeAssistant = (principal: Principal, characterId: CharacterId) => Promise<void>;

/** The user's default preset id, as `UserSettings.seeds` holds it. */
export type ReadDefaultPresetId = (principal: Principal) => Promise<UserSettings["seeds"]["defaultPresetId"]>;

/** One account seed step: seeds a user's content and reports whether the seed completed. */
export type ContentSeedOp = (principal: Principal) => Promise<boolean>;

/** Has this user's default persona been seeded? */
export type PersonaSeededOp = (principal: Principal) => Promise<boolean>;

/** Points the still-unset default and current persona picks at the seeded persona, then latches the seed complete. */
export type MarkPersonaSeededOp = (principal: Principal, seededPersonaId: PersonaId) => Promise<void>;

/** Has the first-run example-plugin install pass latched for this user? */
export type ExamplePluginSeededOp = (principal: Principal) => Promise<boolean>;

/** Latch the first-run example-plugin install pass for this user. */
export type MarkExamplePluginSeededOp = (principal: Principal) => Promise<void>;

/** The showcase plugin versions the seeder recorded for a user, by slug. */
type SeededPluginVersions = Readonly<Record<string, string>>;

export type ReadSeededPluginVersionsOp = (principal: Principal) => Promise<SeededPluginVersions>;

export type WriteSeededPluginVersionsOp = (principal: Principal, versions: SeededPluginVersions) => Promise<void>;

/** Has this user's once-per-recipient distributed-plugin delivery been applied? */
export type DistributedPluginAppliedOp = (principal: Principal) => Promise<boolean>;

/** Latch the once-per-recipient distributed-plugin delivery for this user. */
export type MarkDistributedPluginAppliedOp = (principal: Principal) => Promise<void>;

/** Slug → this user's owned scene-plate background ref, or `null` when the shipped pack has no such plate. */
export type ResolveSeededPlateOp = (principal: Principal, slug: string) => Promise<ThemeBackground | null>;

/** One theme file of an import batch. `fallbackName` names a raw SillyTavern theme that carries no `name`. */
export interface ThemeImportFile {
  readonly bytes: Uint8Array;
  readonly fallbackName?: string;
}

interface ThemeImportBatch {
  readonly ownerId: UserId;
  readonly files: readonly ThemeImportFile[];
  readonly signal: Cancellation;
}

/** The settings-owned theme import, in order, for a bundle descriptor, a profile import or a single file (a batch of
 *  one): a theme equal to an owned one, or to one an earlier theme of the batch lands, reuses that row; a different
 *  one under a taken name lands under the next free name. With `dryRun` it writes nothing and answers, per file, what
 *  the write does with it: reuse the owner's theme for every theme in it (`"library"`), reuse a theme for every theme
 *  in it with at least one landed earlier in the batch (`"upload"`), or write (`null`), with one content key per
 *  theme. A file that does not parse, or carries no theme, answers `null` with no key. Once `signal` aborts it stops
 *  after the file in hand and returns what it has. */
export interface ImportThemes {
  (args: ThemeImportBatch & { readonly dryRun: true }): Promise<readonly ImportAnswer[]>;
  (args: ThemeImportBatch & { readonly dryRun: false }): Promise<readonly SettingsImportOutcome[]>;
}

/** The content hashes of the owner's background library, which a stored background image joins by its own hash. */
export type OwnedBackgroundHashes = (ownerId: UserId) => Promise<ReadonlySet<string>>;

/** An external background added with no URL. */
export const BACKGROUND_URL_EMPTY_OP_CODE = "background_url_empty" as const;

/** Is the memory subsystem on for this host? */
export type IsMemoryEnabledOp = (hostUserId: UserId) => Promise<boolean>;
