import type { HtmlTrustStep } from "@orb/contracts/chat";
import type { AppSettings, GlobalSettingList, GlobalSettingListRow, UserSettingsSection } from "@orb/contracts/settings";
import { appSettingsSchema, rolePresetChoiceSchema } from "@orb/contracts/settings";
import { defineVersionedConfig } from "@orb/contracts/versioned-config";
import { isPlainObject } from "@orb/kit/guards";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** How a note names the owner's settings, which carry no name of their own. */
export const PORTABLE_USER_SETTINGS_ITEM = "your settings";

export const APP_SETTINGS_SCHEMA_VERSION = 14;

// Runtime-flippable, so AppSettings rather than ENV.
export const DEFAULT_LOCAL_MULTI_USER = false;
export const DEFAULT_DISCREET_LOGIN = false;
/** The instance switch is on until an admin turns it off; each user still opts in by hatching (D362). */
export const DEFAULT_BUDDY_ENABLED = true;
/** The longest a buddy may go without its user before the host puts it to sleep, whatever the user's own idle timer
 *  says: a forgotten buddy never holds a Worker past it (D364). */
export const DEFAULT_BUDDY_IDLE_CEILING_MINUTES = 1440;

export const DEFAULT_MAX_IMAGE_BYTES = 5_000_000;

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

export const globalSettingListSchema = z.strictObject({
  rows: z.array(
    z.strictObject({ key: z.string(), valuePreview: z.string(), valueTruncated: z.boolean(), updatedAt: z.number() }) satisfies z.ZodType<GlobalSettingListRow>,
  ),
  total: z.int().nonnegative(),
}) satisfies z.ZodType<GlobalSettingList>;

/** An external background added with no URL. */
export const BACKGROUND_URL_EMPTY_OP_CODE = "background_url_empty" as const;
