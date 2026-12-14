// portability-model — the Backup & Restore pane's pure export/import vocabulary: the human label per
// portable kind, the export-kind set the checkboxes drive, the export-href builder, and the report →
// summary normalizers. No React, no I/O.

import type { ImportWindow } from "@orb/contracts/chat";
import { importWindowSchema } from "@orb/contracts/chat";
import type { CardImportResult, ImportPreview, ImportPreviewItem, ImportPreviewKind, ImportPreviewList } from "@orb/contracts/import";
import { clipImportText, IMPORT_PREVIEW_KINDS, importPreviewSchema, ST_EXPORT_DRY_RUN_QUERY } from "@orb/contracts/import";
import type { PortableKind, SettingNote } from "@orb/contracts/portability";
import { PORTABILITY_ROUTES, PORTABLE_KINDS, settingNoteSchema, WHOLE_LIBRARY_ONLY_KINDS } from "@orb/contracts/portability";
import { isPlainObject } from "@orb/kit/guards";
import type { TreeImportPlan } from "#data";
import { skippedByReason } from "#data";
import {
  cardBooksNotLinkedNote,
  cardImportFailedDetail,
  cardImportRefusalLine,
  DATABANK_SECTION_LABEL,
  IN_LIBRARY_DETAIL,
  inLibraryClause,
  mergeImportWindows,
} from "#lib";
import {
  IMPORT_LEFT_BEHIND_NAMED_MAX,
  IMPORT_LEFT_ON_DISK_PHRASE,
  IMPORT_PREVIEW_SCRIPT_VERDICTS,
  importLeftBehindFiles,
  importPreviewCollidedHandleLine,
  importPreviewPairedFoldersLine,
  importPreviewPresetAddedSectionsLine,
  importPreviewPresetLeftOutLine,
  importPreviewPresetScriptsLine,
  importPreviewScriptEntry,
  importPreviewScriptRefused,
  importPreviewUncomparedNote,
  importSummaryImported,
} from "./import-library-names.ts";

/** One normalized per-file outcome for the report summary. `held` marks a file the library already held: it reused its row
 *  and wrote none. `notes` mirrors the server's per-card
 *  `skippedOverlays` — the planes THIS file's import deliberately did not assert (e.g. "book
 *  kept: primary already exists"). Absent on a failed outcome (nothing landed, so nothing was skipped). */
type ImportOutcomeView = { readonly path: string; readonly detail: string } & (
  | { readonly ok: true; readonly held?: true; readonly notes?: readonly string[] }
  | { readonly ok: false; readonly notes?: never }
);

/** The normalized import result the report summary renders (both import paths map into this). `notes` is
 *  the BATCH-wide list (`bundleImportNotes` flattening, for the bundle arm only — the card arm's
 *  notes are per-file and ride `outcomes[].notes` instead, since that arm already has per-file detail). */
export interface ImportSummary {
  readonly imported: number;
  /** Files the library already held: each reused its row and added nothing. */
  readonly inLibrary: number;
  readonly skipped: number;
  /** Personas the reader chose to merge into one they already own: neither new canon nor a skip. */
  readonly merged: number;
  readonly failed: number;
  readonly outcomes: readonly ImportOutcomeView[];
  readonly notes: readonly string[];
  /** The settings a restored backup carried that did not land as written, by path; the report names each from the registry. */
  readonly settingNotes: readonly SettingNote[];
  /** The import's scope handle — the "Build memory for imported chats" offer's scope; null when it wrote no
   *  real conversation. */
  readonly memoryScope: ImportWindow | null;
}

// Blobs always travel so exported entities keep their media; never a user-facing checkbox.
const ASSETS_KIND = "assets";

const UNOFFERED_KINDS = [ASSETS_KIND, ...WHOLE_LIBRARY_ONLY_KINDS] as const;

type ExportableKind = Exclude<PortableKind, (typeof UNOFFERED_KINDS)[number]>;

function isExportable(kind: PortableKind): kind is ExportableKind {
  return !UNOFFERED_KINDS.some((unoffered) => unoffered === kind);
}

/** The kinds the export checkboxes offer: every portable kind except the always-included `assets` and the kinds only the
 *  whole-library export carries, which travel when every box is ticked and never on a partial pick. */
export const EXPORTABLE_KINDS: readonly ExportableKind[] = PORTABLE_KINDS.filter(isExportable);

/** The human label per portable kind (checkboxes + report copy). */
export const PORTABLE_KIND_LABELS: Record<PortableKind, string> = {
  character: "Characters",
  chat: "Chats",
  persona: "Personas",
  "world-info": "World info",
  regex: "Regex scripts",
  "word-lists": "Word lists",
  databank: DATABANK_SECTION_LABEL,
  preset: "Presets",
  theme: "Themes",
  "user-settings": "Settings",
  tag: "Tags",
  gallery: "Gallery",
  imagery: "Image generation history",
  assets: "Media",
  spend: "Spend history",
  buddy: "Familiar",
};

/** Build the `/api/export/library` download href for the picked kinds. All selected ⇒ no `kinds` param; a partial pick appends `assets` so blobs always travel. */
export function buildLibraryExportHref(selected: ReadonlySet<PortableKind>): string {
  if (selected.size >= EXPORTABLE_KINDS.length) {
    return PORTABILITY_ROUTES.exportLibrary;
  }
  const picked: PortableKind[] = [...EXPORTABLE_KINDS.filter((kind) => selected.has(kind)), ASSETS_KIND];
  return `${PORTABILITY_ROUTES.exportLibrary}?kinds=${picked.join(",")}`;
}

/** The dry run of the download {@link buildLibraryExportHref} builds: the notes its zip's report would hold. */
export function buildLibraryExportDryRunHref(selected: ReadonlySet<PortableKind>): string {
  const href = buildLibraryExportHref(selected);
  return `${href}${href.includes("?") ? "&" : "?"}${ST_EXPORT_DRY_RUN_QUERY}=1`;
}

/** The counts + flattened notes a finished `import-bundle` workload reports (no per-file list
 *  `bundleImportNotes` already flattened the per-file planes into one batch-wide list). */
export interface BundleCounts {
  readonly imported: number;
  readonly inLibrary: number;
  readonly skipped: number;
  /** Folded names of the personas merged into one the reader owns. Keys, so the uploads of a split folder
   *  (which each re-merge the same persona) union instead of adding. */
  readonly mergedKeys: readonly string[];
  readonly failed: number;
  readonly notes: readonly string[];
  readonly settingNotes: readonly SettingNote[];
  readonly memoryScope: ImportWindow | null;
}

/** One span over both scopes; a missing side leaves the other as it is. */
function mergeScopes(a: ImportWindow | null, b: ImportWindow | null): ImportWindow | null {
  if (a === null || b === null) {
    return a ?? b;
  }
  return mergeImportWindows(a, b);
}

/** Narrow an `unknown` workload-succeeded result into the bundle counts. An `import-st` run reports the
 *  maintenance-pass shape (`changed`/`failed`) for `imported`, beside the same `inLibrary` and `skipped` a bundle
 *  reports, so a held entry reads as held and never as skipped. */
export function asBundleCounts(result: unknown): BundleCounts {
  const record: Record<string, unknown> = isPlainObject(result) ? result : {};
  const count = (value: unknown): number => (typeof value === "number" ? value : 0);
  const notes = record["notes"];
  const settingNotes = settingNoteSchema.array().safeParse(record["settingNotes"]);
  const memoryScope = importWindowSchema.safeParse(record["memoryScope"]);
  const failed = count(record["failed"]);
  const imported = record["imported"] === undefined ? count(record["changed"]) : count(record["imported"]);
  const mergedKeys = Array.isArray(record["mergedKeys"]) ? record["mergedKeys"].filter((key): key is string => typeof key === "string") : [];
  return {
    imported,
    // A dry run and a bundle row stored before the held count existed carry neither count.
    inLibrary: count(record["inLibrary"]),
    skipped: count(record["skipped"]),
    mergedKeys,
    failed,
    notes: Array.isArray(notes) ? notes.filter((note): note is string => typeof note === "string") : [],
    settingNotes: settingNotes.success ? settingNotes.data : [],
    memoryScope: memoryScope.success ? memoryScope.data : null,
  };
}

/** The preview a finished dry run reports, or null for any other result. */
export function asImportPreview(result: unknown): ImportPreview | null {
  const preview = isPlainObject(result) ? result["preview"] : undefined;
  const parsed = importPreviewSchema.safeParse(preview);
  return parsed.success ? parsed.data : null;
}

/** Sum two uploads' counts — a planned folder import is several sequential workloads reporting one result. */
export function sumBundleCounts(a: BundleCounts, b: BundleCounts): BundleCounts {
  return {
    imported: a.imported + b.imported,
    inLibrary: a.inLibrary + b.inLibrary,
    skipped: a.skipped + b.skipped,
    mergedKeys: [...new Set([...a.mergedKeys, ...b.mergedKeys])],
    failed: a.failed + b.failed,
    notes: [...a.notes, ...b.notes],
    settingNotes: [...a.settingNotes, ...b.settingNotes],
    memoryScope: mergeScopes(a.memoryScope, b.memoryScope),
  };
}

/** The first few left-behind files by path, clipped, and how many more there are. A path is the owner's own file name, drawn as text. */
function leftBehindFiles(paths: readonly string[]): string {
  const named = paths.slice(0, IMPORT_LEFT_BEHIND_NAMED_MAX).map((path) => clipImportText(path));
  return importLeftBehindFiles(named, paths.length - named.length);
}

/** The plan's own lines, for the preflight AND the summary: what stays on your disk and why, and how many
 *  uploads the folder takes. One builder, so the two surfaces cannot disagree. */
export function planNotes(plan: TreeImportPlan): string[] {
  const lines = skippedByReason(plan.skipped).map(
    ({ reason, paths }) => `${String(paths.length)} file${paths.length === 1 ? "" : "s"} ${IMPORT_LEFT_ON_DISK_PHRASE}: ${reason}. ${leftBehindFiles(paths)}`,
  );
  if (plan.batches.length > 1) {
    lines.push(
      `The folder is over the per-upload cap, so it is sent as ${String(plan.batches.length)} uploads, one after another. Each one imports on its own.`,
    );
  }
  return lines;
}

/** Normalize a finished bundle workload's counts into the summary view (no per-file outcomes). */
export function summarizeBundleCounts({ mergedKeys, ...counts }: BundleCounts): ImportSummary {
  return { ...counts, merged: mergedKeys.length, outcomes: [] };
}

const UNNAMED_CARD = "Unnamed card";

/** Summarize validated per-card outcomes. Optional notes preserve compatibility with older responses. */
/** What a landed card did not land: the server's own notes, then the book references that linked nothing. A card with neither
 *  keeps the notes array it came with. */
function cardOutcomeNotes(card: CardImportResult["imported"][number]): readonly string[] {
  const notes = card.notes ?? [];
  return card.attachedBooksSkipped === 0 ? notes : [...notes, cardBooksNotLinkedNote(card.attachedBooksSkipped)];
}

export function summarizeCardImport(result: CardImportResult): ImportSummary {
  const created = result.imported.filter((card) => card.created);
  const deduped = result.imported.filter((card) => !card.created);
  // The server's own sentence for a refused card is a technical one for the log, so the report says what the Characters import says,
  // keyed on the card's reason: a short reason beside each refused file, and the move that works, once, when no file landed.
  const nothingLanded = result.imported.length === 0 && result.failed.length > 0;
  return {
    imported: created.length,
    inLibrary: deduped.length,
    skipped: 0,
    merged: 0,
    failed: result.failed.length,
    notes: nothingLanded ? [cardImportRefusalLine(result.failed)] : [],
    settingNotes: [],
    // A bare card writes no chat, so it offers no memory build.
    memoryScope: null,
    outcomes: [
      ...created.map((card): ImportOutcomeView => {
        const notes = cardOutcomeNotes(card);
        return {
          path: card.filename ?? UNNAMED_CARD,
          ok: true,
          detail: "Character card",
          ...(notes.length > 0 ? { notes } : {}),
        };
      }),
      ...deduped.map((card): ImportOutcomeView => {
        const notes = cardOutcomeNotes(card);
        return {
          path: card.filename ?? UNNAMED_CARD,
          ok: true,
          held: true,
          detail: IN_LIBRARY_DETAIL,
          ...(notes.length > 0 ? { notes } : {}),
        };
      }),
      ...result.failed.map(
        (card): ImportOutcomeView => ({
          path: card.filename ?? UNNAMED_CARD,
          ok: false,
          detail: cardImportFailedDetail(card.reason),
        }),
      ),
    ],
  };
}

/** A one-line "3 imported · 2 already in your library · 1 skipped · 1 failed" toast/summary caption (only non-zero tallies after the first shown). */
export function summaryCaption(summary: ImportSummary): string {
  const parts = [importSummaryImported(summary.imported)];
  if (summary.inLibrary > 0) {
    parts.push(inLibraryClause(summary.inLibrary));
  }
  if (summary.merged > 0) {
    parts.push(`${summary.merged} merged into existing`);
  }
  if (summary.skipped > 0) {
    parts.push(`${summary.skipped} skipped`);
  }
  if (summary.failed > 0) {
    parts.push(`${summary.failed} failed`);
  }
  return parts.join(" · ");
}

/** The preflight's confirm button, named for what it imports so no other control on the page shares its name. */
export const IMPORT_CONFIRM_NAMES = { folder: "Import this folder", file: "Import this file", files: "Import these files" } as const;

/** A dry run that found nothing a real run would write: no kind holds an item. */
export function previewIsEmpty(preview: ImportPreview): boolean {
  return IMPORT_PREVIEW_KINDS.every((kind) => preview.kinds[kind].total === 0);
}

/** What an import DOES to a library that already has things in it — the sentence the reader needs BEFORE
 *  the request, not in the report afterwards. One home: the preflight is the only place it is spoken. */
export const IMPORT_CONSEQUENCE = [
  "Importing ADDS to your library. Nothing you already have is deleted. Settings in an Orbweaver backup merge into yours.",
  "Anything already in your library (the same card, world book, theme or preset) is left as it is, so running the same import twice is not a duplicate.",
  "A world book, theme or preset that shares a name with a DIFFERENT one of yours is imported under a numbered name, and so is a persona restored from an Orbweaver backup. Two different cards that share a name stay two characters.",
] as const;

/** What the preflight says when the dry run found nothing a real run would write. */
export const IMPORT_NOTHING_FOUND_NOTE = "Nothing to import was found in this folder.";

/** The noun a kind prints beside its count, singular then plural. */
export const KIND_NOUNS: Readonly<Record<ImportPreviewKind, readonly [one: string, many: string]>> = {
  characters: ["character", "characters"],
  chats: ["chat", "chats"],
  personas: ["persona", "personas"],
  worlds: ["world book", "world books"],
  presets: ["preset", "presets"],
  themes: ["theme", "themes"],
  backgrounds: ["background", "backgrounds"],
  groups: ["group", "groups"],
  orphans: ["character made from chats with no card", "characters made from chats with no card"],
  documents: ["Data Bank file", "Data Bank files"],
  gallery: ["gallery image", "gallery images"],
};

export function counted(count: number, [one, many]: readonly [string, string]): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** One kind's summary line: its total, then the entries already in the library, the entries the same as another in the
 *  upload (a run adds nothing for either), the personas that import without art and, for a folder sent in several
 *  uploads, the entries no other upload could be compared with. Every number is the server's exact count, never a count
 *  of the listed names. */
export function previewKindLine(kind: ImportPreviewKind, list: ImportPreviewList): string {
  const { inLibrary, repeat, withoutArt, uncompared } = list.counts;
  const notes = [
    ...(inLibrary === 0 ? [] : [`${String(inLibrary)} already in your library`]),
    ...(repeat === 0 ? [] : [`${String(repeat)} the same as another in this upload`]),
    ...(withoutArt === 0 ? [] : [`${String(withoutArt)} will import without art`]),
    ...(uncompared === 0 ? [] : [importPreviewUncomparedNote(uncompared)]),
  ];
  return [counted(list.total, KIND_NOUNS[kind]), ...notes].join(", ");
}

type PreviewScript = NonNullable<ImportPreviewItem["regexScripts"]>[number];

function scriptVerdict(script: PreviewScript): string {
  if ("refused" in script) {
    return importPreviewScriptRefused(script.refused);
  }
  return script.reuse === undefined ? IMPORT_PREVIEW_SCRIPT_VERDICTS.added : IMPORT_PREVIEW_SCRIPT_VERDICTS[script.reuse];
}

/** An entry's detail lines in the names panel. A preset: its own regex scripts with what the run does with each, then the
 *  sections it gains for orbweaver's own slots, then the fields the run leaves out. A card: the handle it takes when its file name's was held, then the chat folders that joined
 *  it by the name match. Empty for an entry with none of these. */
export function previewItemDetailLines(item: ImportPreviewItem): readonly string[] {
  const scripts = item.regexScripts ?? [];
  const leftOut = item.leftOut ?? [];
  const added = item.addedSections ?? [];
  const folders = item.pairedChatFolders ?? [];
  return [
    ...(item.collidedHandle === undefined ? [] : [importPreviewCollidedHandleLine(item.name, item.collidedHandle)]),
    ...(folders.length === 0 ? [] : [importPreviewPairedFoldersLine(item.name, folders)]),
    ...(scripts.length === 0
      ? []
      : [
          importPreviewPresetScriptsLine(
            item.name,
            scripts.map((script) => importPreviewScriptEntry(script.name, scriptVerdict(script))),
          ),
        ]),
    ...(added.length === 0 ? [] : [importPreviewPresetAddedSectionsLine(item.name, added)]),
    ...(leftOut.length === 0 ? [] : [importPreviewPresetLeftOutLine(item.name, leftOut)]),
  ];
}

/** The preview with its persona counts taken from `judged`, a dry run of the persona files alone under the owner's newer
 *  answers. The listed names stay as the folder's own dry run sent them: only the counts say what a run writes, and the
 *  count line reads those. */
export function withPersonaCounts(preview: ImportPreview, judged: ImportPreview): ImportPreview {
  const { total, counts } = judged.kinds.personas;
  return { ...preview, kinds: { ...preview.kinds, personas: { ...preview.kinds.personas, total, counts } } };
}

/** The profile directories a preview names, in listed order, then `null` when a skip sits at the upload's root. More than one
 *  means the upload holds several profiles, so the reader needs each entry's profile beside it. */
export function previewProfiles(preview: ImportPreview): readonly (string | null)[] {
  const named = new Set<string>();
  for (const kind of IMPORT_PREVIEW_KINDS) {
    for (const { source } of preview.kinds[kind].items) {
      named.add(source.profile);
    }
  }
  let atRoot = false;
  for (const { source } of preview.skipped.items) {
    if (source.profile === null) {
      atRoot = true;
    } else {
      named.add(source.profile);
    }
  }
  return atRoot ? [...named, null] : [...named];
}
