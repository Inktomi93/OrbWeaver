// The one home for the orb-native user-settings-backup serde, both directions over one canonical shape.
// Pure: zero I/O, zero db. It maps a share-safe projection of `UserSettings` to/from the orb-native .json
// interchange bytes.
//
// The secrets fence: a settings export must be safe to share. The serde output type is a closed allowlist
// of share-safe namespaces — a credential/connection-source/auth field is structurally unrepresentable in
// the output (no key on `PortableUserSettings`, tsc-rejected). This is an allowlist, not a denylist: a new
// namespace added to `UserSettings` is excluded by default (the tuple is fixed, not derived), so a future
// sensitive namespace can never silently leak. Raw API keys/tokens/password hashes never live in
// user_settings at all (they are the credentials domain's, which has no portable entity); this fence is
// defense-in-depth over an already key-free blob.
//
// Restore is a per-namespace merge: parse yields only the namespaces the file actually carried, so the
// import verb never clobbers a namespace the file omitted. The payload is read leaf by leaf
// (`parseDroppingRejected`) against the settings the import lands on: every leaf the schema accepts lands as the file
// carries it, and a rejected leaf keeps the current value, as an omitted namespace does, so an import never silently
// overwrites a good value. Each rejected leaf is named in the parse's notes by its path in the file: the readable setting
// names live only in the client's settings registry, which the server cannot read. A payload that is no object, or that no
// leaf read can repair, refuses the whole file as malformed, so an import reports it failed rather than imported.
//
// Round-trip drift guard: buildUserSettingsBackup(parseUserSettingsBackup(buildUserSettingsBackup(x)))
// deep-equals buildUserSettingsBackup(x).
//
// The file's version IS the payload's settings version, so the import reads the payload through the same lifts a
// stored row runs. A lift that changes what a present key means (auto-continue's switch folded into its count) would
// otherwise misread an old file as today's shape. A file from a newer build is refused by name by the spine's version
// gate. A file written before the stamp says version 1 and carries no settings version; its payload is read as the last
// settings version before the stamp.

import type { ProseOverride } from "@orb/contracts";
import { proseOverrideFromLegacy } from "@orb/contracts";
import { EXTRACTION_MODES, IMAGERY_CAPTION_SLOT_IDS, IMAGERY_TEMPLATE_SLOT_IDS, MULTIMODAL_MODES } from "@orb/contracts/imagery";
import type { ImportFieldNote } from "@orb/contracts/import";
import { importNoteLine } from "@orb/contracts/import";
import type { PortableParse, SettingNote } from "@orb/contracts/portability";
import { USER_SETTINGS_SCHEMA_KIND } from "@orb/contracts/portability";
import type { UserSettings, UserSettingsSection } from "@orb/contracts/settings";
import { AUTO_CONTINUE_ROUNDS_OFF, DEFAULT_USER_SETTINGS, SMOOTH_STREAM_OFF, USER_SETTINGS_SCHEMA_VERSION, userSettingsSchema } from "@orb/contracts/settings";
import type { VersionedLeafFallback } from "@orb/contracts/versioned-config";
import { defineVersionedConfig } from "@orb/contracts/versioned-config";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import { defineJsonObjectSerde } from "#primitives/serde/lib";

// The file version every backup written before the stamp carries, and the settings version its payload was read at.
const PRE_STAMP_FILE_VERSION = 1;
const PRE_STAMP_SETTINGS_VERSION = 10;

// The settings version a file's payload was written at.
function payloadSettingsVersion(fileVersion: number): number {
  return fileVersion === PRE_STAMP_FILE_VERSION ? PRE_STAMP_SETTINGS_VERSION : fileVersion;
}

// The allowlist (the fence) — the only share-safe UserSettings namespaces. Fixed, not derived from
// UserSettings, so a new namespace is excluded by default. Order = deterministic serialization order.
// Fenced out: `schemaVersion` and every other member of `USER_SETTINGS_SECTIONS`.
export const SHARE_SAFE_SETTINGS_NAMESPACES = [
  "appearance",
  "theme",
  "memory",
  "chat",
  "persona",
  "worldInfo",
  "notifications",
] as const satisfies readonly UserSettingsSection[];

/** The share-safe namespace union — the fence at the type level (a namespace not here is unrepresentable). */
export type ShareSafeSettingsNamespace = (typeof SHARE_SAFE_SETTINGS_NAMESPACES)[number];

/** The serde's closed output type: `UserSettings` narrowed to only the share-safe namespaces. */
export type PortableUserSettings = Pick<UserSettings, ShareSafeSettingsNamespace>;

/** Project a full `UserSettings` down to the share-safe allowlist (the runtime fence, mirroring the type
 *  fence). A credential/connection/auth field in any excluded namespace is never read, so it cannot reach
 *  the wire. */
export function projectShareSafe(full: UserSettings): PortableUserSettings {
  const out: Partial<PortableUserSettings> = {};
  for (const ns of SHARE_SAFE_SETTINGS_NAMESPACES) {
    copyNamespace(out, full, ns);
  }
  return out as PortableUserSettings;
}

/** Type-safe single-namespace copy (a union-indexed `dst[ns] = src[ns]` is rejected by tsc, (`pnpm typecheck`)). */
function copyNamespace<K extends ShareSafeSettingsNamespace>(dst: Partial<Pick<PortableUserSettings, K>>, src: Pick<PortableUserSettings, K>, key: K): void {
  dst[key] = src[key];
}

/** Type-safe single-namespace copy into the parse output (same reason as `copyNamespace`). */
function takeNamespace<K extends ShareSafeSettingsNamespace>(dst: Partial<Pick<PortableUserSettings, K>>, healed: Pick<UserSettings, K>, key: K): void {
  dst[key] = healed[key];
}

// The file as the envelope carries it: the raw payload and the settings version it was written at.
interface BackupFile {
  readonly settings: unknown;
  readonly settingsVersion: number;
}

const SETTINGS_FIELD = "settings";
/** What a rejected setting's note names its path below: the rest of `field` is the path in the settings blob. */
export const SETTINGS_NOTE_PREFIX = `${SETTINGS_FIELD}.`;

/** One rejected setting as a line of text, for a door with no label registry (a run's progress stream). */
export function settingNoteLine({ path, outcome }: SettingNote): string {
  return importNoteLine({ field: `${SETTINGS_NOTE_PREFIX}${path}`, reason: REJECTED_LEAF[outcome] });
}
const REJECTED_LEAF: Record<VersionedLeafFallback, string> = {
  kept: "the file's value for this setting is not valid, so it was skipped and your current value was kept",
  default: "the file's value for this setting is not valid, so it was skipped and the setting uses its default",
  "left-out": "this entry in the file's list is not valid, so it was left out and the rest of the list was imported",
};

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

/** The fence, applied at the wire boundary: only the allowlisted namespaces the file actually carried
 *  survive; any non-allowlisted key (a crafted `routing`/`credential`) is never read. */
function takeShareSafe({ settings: raw, settingsVersion }: BackupFile, kept: Partial<PortableUserSettings>): UserSettingsParse {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: "malformed" };
  }
  const read = userSettingsConfig.parseDroppingRejected(raw, settingsVersion, kept);
  if (read === null) {
    return { ok: false, reason: "malformed" };
  }
  const settings: Partial<PortableUserSettings> = {};
  const carried: string[] = [];
  for (const ns of SHARE_SAFE_SETTINGS_NAMESPACES) {
    if (Object.hasOwn(raw, ns)) {
      takeNamespace(settings, read.value, ns);
      carried.push(ns);
    }
  }
  const notes = read.dropped
    .filter(({ path }) => carried.some((ns) => path === ns || path.startsWith(`${ns}.`)))
    .map(({ path, fallback }) => ({ field: `${SETTINGS_NOTE_PREFIX}${path}`, reason: REJECTED_LEAF[fallback], fallback }));
  return { ok: true, value: settings, notes };
}

// The fence PROJECTION stays outside the spine (it is this family's security property, not a serde
// mechanic); the spine owns only the envelope, decode, and version gate.
// The envelope gate has already accepted `schemaVersion` (a positive integer no newer than this build's) before the body
// parse reads it here.
const userSettingsSerde = defineJsonObjectSerde<BackupFile, { readonly schemaVersion: number; readonly settings: unknown }>({
  schemaKind: USER_SETTINGS_SCHEMA_KIND,
  schemaVersion: USER_SETTINGS_SCHEMA_VERSION,
  bodySchema: z.object({ schemaVersion: z.int().positive(), settings: z.unknown() }).strip(),
  toWire: ({ settings, settingsVersion }) => ({ schemaVersion: settingsVersion, settings }),
  fromWire: (body) => ({ settings: body.settings, settingsVersion: payloadSettingsVersion(body.schemaVersion) }),
});

/** A rejected setting's note: this serde raises no other, so what took the setting's place is always named. */
export interface RejectedSettingNote extends ImportFieldNote {
  readonly fallback: VersionedLeafFallback;
}

/** What {@link parseUserSettingsBackup} answers: the namespaces the file carried and a note for each rejected setting, or the
 *  reason the file was refused. */
export type UserSettingsParse =
  | { readonly ok: true; readonly value: Partial<PortableUserSettings>; readonly notes: readonly RejectedSettingNote[] }
  | Extract<PortableParse<never>, { readonly ok: false }>;

/** Serialize a share-safe settings projection to the orb-native user-settings-backup JSON bytes (the
 *  inverse of `parseUserSettingsBackup`). Emits only the present allowlisted namespaces, in allowlist
 *  order. */
export function buildUserSettingsBackup(safe: Partial<PortableUserSettings>): Uint8Array {
  const settings: Record<string, unknown> = {};
  for (const ns of SHARE_SAFE_SETTINGS_NAMESPACES) {
    const value = safe[ns];
    if (value !== undefined) {
      settings[ns] = value;
    }
  }
  return userSettingsSerde.build({ settings, settingsVersion: USER_SETTINGS_SCHEMA_VERSION });
}

/** Parse orb-native user-settings-backup JSON bytes to a `Partial<PortableUserSettings>`, or the typed reason they
 *  were refused. `kept` is the settings the file lands on: a leaf the file carries but the schema rejects takes the
 *  value `kept` holds there, or its default when `kept` holds none. */
export function parseUserSettingsBackup(bytes: Uint8Array, kept: Partial<PortableUserSettings>): UserSettingsParse {
  const parsed = userSettingsSerde.parse(bytes);
  return parsed.ok ? takeShareSafe(parsed.value, kept) : parsed;
}
