import type { createCharacterSchema } from "@orb/contracts/character";
import { CARD_VERSION_MAX, CREATOR_MAX, GREETINGS_MAX, NICKNAME_MAX, SOURCE_MAX, TEXT_MAX } from "@orb/contracts/character";
import type { StUserPlane } from "@orb/contracts/import";
import { ST_CHAT_PRESET_FAMILY } from "@orb/contracts/import";
import type { BackupFormatVerdict } from "@orb/contracts/portability";
import { BACKUP_FORMAT_NAME, PORTABLE_BACKUP_FORMAT_VERSION, portableBackupFormatSchema } from "@orb/contracts/portability";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";

/** Clamp a string to `max` (null/undefined pass through) — the string half of the import repair. */
function clampStr(v: string, max: number): string;
function clampStr(v: string | undefined, max: number): string | undefined;
function clampStr(v: string | null | undefined, max: number): string | null | undefined;
function clampStr(v: string | null | undefined, max: number): string | null | undefined {
  return typeof v === "string" && v.length > max ? v.slice(0, max) : v;
}

/**
 * Best-effort REPAIR of an imported card candidate BEFORE validation: clamp over-cap strings and oversized
 * arrays to the contract limits so a foreign card with a too-long field (a novella stuffed in
 * `character_version`, a hundred-and-one greetings) still imports instead of being rejected outright. This is
 * the "repair, then isolate" boundary posture — structural/type defects it cannot fix fall through to the
 * import loop's per-card isolation (skip + count, never abort the batch).
 *
 * IMPORT-ONLY: the tRPC create/update path does NOT call this — a user editing their own card must see the
 * real limit, not a silent truncation. Lives here, beside the caps + `createCharacterSchema`, so the repair
 * and the limits it clamps to can never drift.
 */
export function repairImportedCardInput(input: z.input<typeof createCharacterSchema>): z.input<typeof createCharacterSchema> {
  return {
    ...input,
    personality: clampStr(input.personality, TEXT_MAX),
    scenario: clampStr(input.scenario, TEXT_MAX),
    exampleMessages: clampStr(input.exampleMessages, TEXT_MAX),
    systemPrompt: clampStr(input.systemPrompt, TEXT_MAX),
    postHistoryInstructions: clampStr(input.postHistoryInstructions, TEXT_MAX),
    creatorNotes: clampStr(input.creatorNotes, TEXT_MAX),
    creator: clampStr(input.creator, CREATOR_MAX),
    cardVersion: clampStr(input.cardVersion, CARD_VERSION_MAX),
    nickname: clampStr(input.nickname, NICKNAME_MAX),
    greetings: Array.isArray(input.greetings)
      ? input.greetings.slice(0, GREETINGS_MAX).map((g) => ({ ...g, text: clampStr(g.text, TEXT_MAX) }))
      : input.greetings,
    source: Array.isArray(input.source) ? input.source.slice(0, SOURCE_MAX).map((s) => clampStr(s, TEXT_MAX)) : input.source,
  };
}

/** The name a SillyTavern chat-completion preset saved as `<stem>.json` lands under. */
export function stChatPresetName(stem: string): string {
  return `${stem} (${ST_CHAT_PRESET_FAMILY})`;
}

/** Why a run refuses an upload staged with no recorded digest: it cannot tell the bytes are what the server wrote. */
export const STAGED_UPLOAD_OUTDATED = "This upload was staged before the server recorded its contents. Upload it again.";

/** The `user/` plane holding the Data Bank's files, each already converted to text by SillyTavern. */
export const ST_DATABANK_PLANE = "files" satisfies StUserPlane;

/** The `user/` plane holding one gallery folder per character. */
export const ST_GALLERY_PLANE = "images" satisfies StUserPlane;

const TEXT_COMPLETION_LIVE = "the live text-completion preset, which Orbweaver does not use";

/** Why each unhandled `settings.json` section has no importer (ST snake_case section names). */
export const ST_SETTINGS_UNHANDLED_REASONS: ReadonlyMap<string, string> = new Map([
  ["textgenerationwebui_settings", TEXT_COMPLETION_LIVE],
  ["nai_settings", TEXT_COMPLETION_LIVE],
  ["kai_settings", TEXT_COMPLETION_LIVE],
  [
    "world_info_settings",
    "global world-info activation knobs have no orb home; the per-character charLore bindings ARE read (see the world name-link section) and per-book WI is imported",
  ],
  ["horde_settings", "Horde backend config — no import canon"],
  [
    "extension_settings",
    "extension state — READ for regex (global scripts import; see the regex section; regex_presets/character_allowed_regex have no orb counterpart) and READ for the Data Bank index (attachments, character_attachments, disabled_attachments) and the gallery folder overrides (gallery.folders), whose files import; the rest is out of scope",
  ],
  ["background", "which background was SELECTED — selection state; the background IMAGES themselves import"],
  ["proxies", "connection proxy config — no import canon"],
  ["selected_proxy", "selected proxy — no import canon"],
  ["firstRun", "ST first-run flag — install state, not canon"],
  ["accountStorage", "ST per-account browser-storage mirror — session state, not canon"],
  ["currentVersion", "the ST version stamp that wrote this profile — provenance, nothing to import"],
  ["username", "the ST account's own display name — orb identity is per-install (personas ARE imported)"],
  ["active_character", "which character was open when ST last saved — selection state, not canon"],
  ["active_group", "which group was open when ST last saved — selection state (the GROUPS themselves import)"],
  ["user_avatar", "which persona avatar was selected — selection state (the personas + avatars themselves import)"],
  ["amount_gen", "legacy top-level response length — superseded by the per-family preset blobs"],
  ["max_context", "legacy top-level context size — superseded by the per-family preset blobs"],
  ["main_api", "which backend ST was pointed at — orb connections are configured per-install, never imported"],
  ["swipes", "the swipes-enabled UI toggle — a client preference; the swipe DATA itself imports with each chat"],
]);

// Only the two keys every version keeps: a later version may add keys, and its number is read before any shape it owns.
const backupFormatHeadSchema = z.object({ format: z.literal(BACKUP_FORMAT_NAME), version: z.int().positive() }).strip();

/** Judge the text of a {@link PORTABLE_BACKUP_FORMAT_FILE}. The version is compared before the body is held to a
 *  shape, so a newer build's file is named newer whatever keys it adds; only a version this build writes is parsed
 *  strictly. */
export function backupFormatVerdict(text: string): BackupFormatVerdict {
  const value = parseJsonText(text);
  const head = backupFormatHeadSchema.safeParse(value);
  if (!head.success) {
    return { kind: "unreadable" };
  }
  if (head.data.version > PORTABLE_BACKUP_FORMAT_VERSION) {
    return { kind: "newer", version: head.data.version };
  }
  return portableBackupFormatSchema.safeParse(value).success ? { kind: "restorable" } : { kind: "unreadable" };
}
