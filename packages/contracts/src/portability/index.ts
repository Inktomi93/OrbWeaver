// @orb/contracts/portability — the entity-agnostic export/import REGISTRY contract. The delivery core
// streams a zip of every entity's files and, on upload, routes each file back to the owning entity via
// a registry of descriptors it iterates — it knows nothing about any specific entity. Function seams
// remain server-side types; import-outcome schemas also support outcomes exposed by transport.

import type { UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";

import { VERSIONED_LEAF_FALLBACKS, versionedParseFailureSchema } from "#versioned-config";
import type { ImportFieldNote } from "../import/field-note.ts";
import { importTextSchema } from "../import/preview.ts";
import type { AppearanceSettings } from "../settings/appearance.ts";
import type { PortableSchemaKind } from "./envelope.ts";

export {
  BUDDY_SCHEMA_KIND,
  CHAT_BUNDLE_SCHEMA_KIND,
  DATABANK_SCHEMA_KIND,
  GALLERY_SCHEMA_KIND,
  IMAGERY_SCHEMA_KIND,
  PERSONA_SCHEMA_KIND,
  REGEX_SCRIPT_SCHEMA_KIND,
  SPEND_LEDGER_SCHEMA_KIND,
  TAG_LIBRARY_SCHEMA_KIND,
  THEME_SCHEMA_KIND,
  USER_SETTINGS_SCHEMA_KIND,
  WORD_LIST_SCHEMA_KIND,
  WORLD_INFO_SCHEMA_KIND,
} from "./envelope.ts";
export { exportCharacterPath, exportChatPath, PORTABILITY_ROUTES } from "./routes.ts";

/** The closed set of portable entity kinds. New entity = one member here + the union widens everywhere.
 *  Declaration order is the design's list; import order is a separate concern (below). */
export const PORTABLE_KINDS = [
  "character",
  "chat",
  "persona",
  "world-info",
  // The regex SCRIPT LIBRARY (D121-E). Attachments are junction rows to characters/presets/chats, which
  // are NOT carried by this bundle — a restored script lands in the library, un-attached, except for the
  // GLOBAL scope (which is a property of the script itself and rides in the file).
  "regex",
  // The Word lists library (D358), one file per list. A preset names its lists, so a restored list is used again by
  // every restored preset that names it.
  "word-lists",
  // The databank DOCUMENT library. `extractedText` IS the canon, so one file per document; the derived
  // vector layer never travels (it is re-runnable — import re-enqueues the ingest). `global` + the character
  // attachments ride (the latter by handle); the chat attachment does not (chat ids are not preserved).
  "databank",
  "preset",
  "theme",
  "user-settings",
  "tag",
  // Curated media rows; blobs travel via `assets`, this carries the curation. Re-links the character
  // by handle (ids aren't preserved) and the image by its content hash, then by its carried id.
  "gallery",
  // The CAS blob bundle. Heterogeneous mime, so self-describing filenames (`assets/<hash>`).
  "assets",
  "imagery",
  // The owner's spend ledger: money already paid for calls that leave no canon row of their own. One file per owner;
  // a restore adds only the entries the box does not already hold, so a re-upload never doubles spend.
  "spend",
  // The owner's buddy (D362): its grants and settings in the main database and its sessions in the buddy database. It
  // restores into the account that made it and no other, so the file names that account and the restore checks it.
  "buddy",
] as const;

/** A portable entity kind — the routing key that ties a bundle subdirectory to its owning descriptor. */
export type PortableKind = (typeof PORTABLE_KINDS)[number];

/** Native archive directories, shared by export descriptors and folder-layout admission. */
export const PORTABLE_DIRECTORIES = {
  character: "characters/",
  chat: "chats/",
  persona: "personas/",
  "world-info": "world-info/",
  regex: "regex/",
  "word-lists": "word-lists/",
  databank: "databank/",
  preset: "presets/",
  theme: "themes/",
  "user-settings": "user-settings/",
  tag: "tags/",
  gallery: "gallery/",
  assets: "assets/",
  imagery: "imagery/",
  spend: "spend/",
  buddy: "buddy/",
} as const satisfies Readonly<Record<PortableKind, string>>;

/** Fixed dependency order the core imports a full bundle in — personas/world-info/tags land before
 *  characters, characters+personas before chats — so foreign-key-style attachments resolve. */
export const PORTABLE_IMPORT_ORDER = [
  // assets FIRST: blobs restore under their original ids, or onto the owner's copy of the same bytes, before
  // anything references them.
  "assets",
  "user-settings",
  "tag",
  "persona",
  "world-info",
  // regex before character/preset: a card's carried script references re-link against library rows that
  // already exist (the world-info-before-character precedent).
  "regex",
  "character",
  // databank after character + assets: its character attachments re-link by handle and its source blob by the
  // carried assetId, which names a row only when the asset restored under it. An unresolvable handle simply
  // leaves the document unattached.
  "databank",
  // gallery after character + assets; an unresolvable character handle survives un-charactered.
  "gallery",
  "word-lists",
  "preset",
  "theme",
  "chat",
  // buddy after assets: a made-your-own pet keeps its sheet only when the carried assetId names an image the restoring
  // account owns. Its plugins are installed code, which a backup never holds.
  "buddy",
  "imagery",
  // spend references nothing, so it lands last.
  "spend",
] as const satisfies readonly PortableKind[];

/** The kinds only a whole-library export carries: the owner's own records, not any one item's, so a partial pick
 *  never names them and the export door refuses one that does. */
export const WHOLE_LIBRARY_ONLY_KINDS = ["spend", "buddy"] as const satisfies readonly PortableKind[];

/** A text download returned by a single-entity export; its contents retain the entity's own codec. */
export const portableTextFileSchema = z.strictObject({ filename: z.string(), fileText: z.string() });

/** Where one imported file landed: the name it carries now, the file's own name when a collision suffix applied, and
 *  whether a row was minted (false = an owned entity with equal content was reused). */
const importLandingSchema = z.strictObject({ created: z.boolean(), name: z.string(), renamedFrom: z.string().nullable() });

/** Where one imported world book landed, plus each field its file spelled wrong that the import left out (empty for a
 *  file read whole). */
export const worldImportLandingSchema = importLandingSchema.extend({ notes: z.array(z.string()).readonly() });

/** The viewer's own Appearance settings a SillyTavern theme key names an equivalent of. Each is a key of the appearance
 *  settings, so a rename there fails `tsc` here; the Looks note names each by its production label. */
export const THEME_LEFTOVER_APPEARANCE_SETTINGS = [
  "fontScale",
  "chatWidthPct",
  "avatarShape",
  "avatarAspect",
  "chatStyle",
  "blurSurfaces",
  "showGenerationTimer",
  "showTimestamps",
  "showModelIcon",
  "showMessageId",
  "showInChatAvatars",
  "showTokenCount",
  "messageActions",
  "reducedMotion",
] as const satisfies readonly (keyof AppearanceSettings)[];
export type ThemeLeftoverAppearanceSetting = (typeof THEME_LEFTOVER_APPEARANCE_SETTINGS)[number];

/** Why a SillyTavern theme key was left behind, and so whether the person has anything to do: `appearance` is a display
 *  choice the viewer sets themselves in Appearance (the settings it names), `no-equivalent` has no counterpart here, and
 *  `faint-colour` is a text colour dropped because it would not be readable on its background. A consumer that says
 *  something for each maps over this tuple, so a new kind fails `tsc` where it is missing. */
export const THEME_LEFTOVER_REASON_KINDS = ["appearance", "no-equivalent", "faint-colour"] as const;
export type ThemeLeftoverReasonKind = (typeof THEME_LEFTOVER_REASON_KINDS)[number];
const [APPEARANCE_KIND, NO_EQUIVALENT_KIND, FAINT_COLOUR_KIND] = THEME_LEFTOVER_REASON_KINDS;

const themeLeftoverReasonSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal(APPEARANCE_KIND), settings: z.array(z.enum(THEME_LEFTOVER_APPEARANCE_SETTINGS)).min(1).readonly() }),
  z.strictObject({ kind: z.literal(NO_EQUIVALENT_KIND) }),
  z.strictObject({ kind: z.literal(FAINT_COLOUR_KIND) }),
]);
export type ThemeLeftoverReason = z.infer<typeof themeLeftoverReasonSchema>;

/** One SillyTavern theme key the file carried that found no orb theme field: its own name and why it was left. */
const themeLeftoverSchema = z.strictObject({ key: z.string().min(1), reason: themeLeftoverReasonSchema });
export type ThemeLeftover = z.infer<typeof themeLeftoverSchema>;

/** Where one imported theme landed, plus the SillyTavern keys the file carried that found no orb field (empty for an orb-native
 *  file). They describe the file, so a reused theme states the same keys. */
export const themeImportLandingSchema = importLandingSchema.extend({ unmapped: z.array(themeLeftoverSchema).readonly() });

// ── the uniform file envelope ────────────────────────────────────────────────────────────────────────
// Every orb-NATIVE portable file carries this header. An envelope with no consumer is dead weight, because
// each serde re-spells it structurally and the spellings drift: the ONE
// consumer is `@orb/server/primitives/serde/lib`, the spine every orb-native JSON serde is defined through, so a
// family cannot re-spell it. Foreign wire formats (ST cards, ST chat jsonl) carry no envelope by
// design and are not defined through the spine.

/** The uniform header on every orb-native portable file. `schemaKind` fences a file from every other
 *  portable family (the upload router routes on it); `schemaVersion` is the lift-walk key — a reader
 *  accepts `<= its own` and refuses newer. */
export interface PortableEnvelope {
  readonly schemaKind: PortableSchemaKind;
  readonly schemaVersion: number;
}

// Why a portable file did not parse. One axis for every orb-native family, so the per-file import outcome
//  can say "written by a newer orbweaver" rather than a single uniform "not a valid X file".
//
//  `invalid-encoding` is DISTINCT from `not-json`: the shared decode boundary
//  (`@orb/server/primitives/serde/lib`'s `decodeObject`) would let a non-fatal `TextDecoder` turn malformed
//  UTF-8 bytes into U+FFFD, and the corrupted string still passes `JSON.parse` — a corrupted artifact
//  "imports successfully" with altered text. Byte fidelity is checked BEFORE `JSON.parse` even runs, so a
//  file that fails it never reaches the JSON-syntax check at all; the two reasons are never both true of one file.
const PORTABLE_PARSE_FAILURES = ["not-json", "invalid-encoding", "foreign-kind", "newer-version", "malformed"] as const;

export type PortableParseFailure = (typeof PORTABLE_PARSE_FAILURES)[number];

/** A parse outcome: the canonical value, or the reason the bytes were refused. Never throws — the delivery
 *  core's per-file isolation depends on a malformed file being a value, not an exception. `notes` name each field a
 *  foreign file spelled wrong that the parse left out, for the door to show. */
export type PortableParse<T> =
  | { readonly ok: true; readonly value: T; readonly notes?: readonly ImportFieldNote[] }
  | { readonly ok: false; readonly reason: PortableParseFailure };

/** One portable file inside a bundle: its path relative to the entity's dir, plus the raw bytes. */
export interface PortableFile {
  /** Relative to the descriptor's dir, e.g. "Aria.png" or "my-preset.json". */
  readonly filename: string;
  readonly bytes: Uint8Array;
}

/** The per-file import result the core aggregates into the bundle report. `importFile` never throws for
 *  one malformed file — it returns ok:false with an error string, so one bad entry can't abort the bundle. */
export type PortableImportOutcome = Readonly<z.output<typeof portableImportOutcomeSchema>>;

/** How an export carried a row it could not read in full: left out of the bundle, or written without its metadata. */
export const PORTABLE_EXPORT_CARRY = { leftOut: "left-out", withoutMetadata: "without-metadata" } as const;

// One row an export could not carry as stored, named for the person who downloads the bundle.
const portableExportNoteSchema = z.strictObject({
  kind: z.enum(PORTABLE_KINDS),
  /** The stored row the note is about, or null for the owner's one settings blob. Names repeat; this does not. */
  rowId: z
    .union([typeIdSchema(ID_PREFIX.preset), typeIdSchema(ID_PREFIX.theme), typeIdSchema(ID_PREFIX.persona), typeIdSchema(ID_PREFIX.worldEntry)])
    .nullable(),
  /** The row as its owner knows it: a preset, theme, persona or book name, or a book's entry title. */
  item: z.string(),
  /** The refusal code the row would raise on a single-item export. */
  code: z.string(),
  failure: versionedParseFailureSchema,
  carried: z.enum(PORTABLE_EXPORT_CARRY),
});

export type PortableExportNote = z.infer<typeof portableExportNoteSchema>;

/** How a note names the owner's settings, which carry no name of their own. */
export const PORTABLE_USER_SETTINGS_ITEM = "your settings";

/** Where an export reports a row it could not carry as stored. The library zip writes every note to
 *  {@link PORTABLE_EXPORT_REPORT_FILE}; a single-item door refuses on the first. */
export type PortableExportNotes = (note: PortableExportNote) => void;

/** The library zip's report of rows it left out or carried incomplete, at the archive root, written only when the
 *  export has a note. It is advisory, for the person who downloaded the bundle: no import reads it as data. This
 *  build's bundle importer passes it by; an older build counts it as an unrouted skip, as it does any root file. */
export const PORTABLE_EXPORT_REPORT_FILE = "export-report.json";

/** The body of {@link PORTABLE_EXPORT_REPORT_FILE}. */
export const portableExportReportSchema = z.strictObject({ notes: z.array(portableExportNoteSchema) });

export type PortableExportReport = z.infer<typeof portableExportReportSchema>;

/** The library zip's format file at the archive root, which every library export writes. It names the archive an
 *  Orbweaver library backup and the format version that wrote it, so an upload door tells a backup by it rather than
 *  by guessing from directory names a SillyTavern folder can share. No import reads it as data. */
export const PORTABLE_BACKUP_FORMAT_FILE = "orbweaver-backup.json";

/** The format version this build writes, and the newest one it restores. */
export const PORTABLE_BACKUP_FORMAT_VERSION = 1;

const BACKUP_FORMAT_NAME = "orbweaver-library";

/** The body of {@link PORTABLE_BACKUP_FORMAT_FILE}. */
export const portableBackupFormatSchema = z.strictObject({ format: z.literal(BACKUP_FORMAT_NAME), version: z.int().positive() });

export type PortableBackupFormat = z.infer<typeof portableBackupFormatSchema>;

/** The format file this build writes. */
export const PORTABLE_BACKUP_FORMAT: PortableBackupFormat = { format: BACKUP_FORMAT_NAME, version: PORTABLE_BACKUP_FORMAT_VERSION };

// Only the two keys every version keeps: a later version may add keys, and its number is read before any shape it owns.
const backupFormatHeadSchema = z.object({ format: z.literal(BACKUP_FORMAT_NAME), version: z.int().positive() }).strip();

/** What a backup's format file says about restoring it on this build. */
export type BackupFormatVerdict = { readonly kind: "restorable" } | { readonly kind: "newer"; readonly version: number } | { readonly kind: "unreadable" };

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

// A server-side descriptor, composed from each domain's export + import verbs and its serde. The
// delivery core iterates a list of these — the only seam between the entity-agnostic core and per-entity logic.
export interface PortableEntity {
  readonly kind: PortableKind;
  /** The bundle subdirectory (e.g. "characters/", "presets/") — the only per-entity routing key on upload. */
  readonly dir: string;
  /** Stream the owner's rows as portable files, lazily. Abort is owned by the core's iteration loop, not
   *  the descriptor — AbortSignal cannot live in this isomorphic, DOM/node-free contract. */
  readonly exportAll: (ownerId: UserId, note: PortableExportNotes) => AsyncIterable<PortableFile>;
  /** Import ONE file into the owner's library (idempotent). Never throws for a malformed file. */
  readonly importFile: (ownerId: UserId, file: PortableFile) => Promise<PortableImportOutcome | PortableSettingsRestoreOutcome>;
}

/** The registry the delivery core iterates. Assembled ONCE at entry/compose; adding an entity appends its
 *  descriptor. The core imports a full bundle in PORTABLE_IMPORT_ORDER, independent of this array's order. */
export type PortabilityRegistry = readonly PortableEntity[];

/** A setting a backup carried that did not land as written: its path in the settings blob (`chat.autoSwipe`), and what took
 *  its place. The path is data; the client names the setting from its own registry and says the outcome in its own words. */
export const settingNoteSchema = z.strictObject({ path: z.string().min(1), outcome: z.enum(VERSIONED_LEAF_FALLBACKS) });
export type SettingNote = z.infer<typeof settingNoteSchema>;

export const portableImportOutcomeSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    created: z.boolean().exactOptional(),
    /** The name the library row carries, clipped: the row's current name when the file was held, else the written row's. */
    label: importTextSchema.exactOptional(),
    error: z.never().exactOptional(),
    notes: z.array(z.string()).readonly().exactOptional(),
    memoryChatIds: z.array(typeIdSchema(ID_PREFIX.chat)).readonly().exactOptional(),
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.string(),
    created: z.never().exactOptional(),
    label: z.never().exactOptional(),
    notes: z.never().exactOptional(),
    memoryChatIds: z.never().exactOptional(),
  }),
]);

/** What a user-settings restore answers: the portable outcome and, on a success, each setting the file carried that did not
 *  land as written. No other kind's outcome carries the field. */
export type PortableSettingsRestoreOutcome =
  | (Extract<PortableImportOutcome, { readonly ok: true }> & { readonly settingNotes?: readonly SettingNote[] })
  | Extract<PortableImportOutcome, { readonly ok: false }>;
