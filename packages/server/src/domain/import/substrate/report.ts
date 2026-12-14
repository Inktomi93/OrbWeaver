import type { BulkImportRefusedRow } from "@orb/contracts/chat";
import { MESSAGE_TEXT_MAX_CHARS } from "@orb/contracts/chat";
import type { ImportPreviewKind } from "@orb/contracts/import";
import { IMPORT_PREVIEW_KINDS, importNoteLine, ST_PROFILE_UNHANDLED_REASONS } from "@orb/contracts/import";
import type { ImportBookNote, ImportReport, ImportSkippedCard } from "../contract/results.ts";
import { ST_SETTINGS_UNHANDLED_REASONS } from "./index.ts";

function unhandledReason(name: string): string | undefined {
  return ST_PROFILE_UNHANDLED_REASONS.get(name) ?? ST_SETTINGS_UNHANDLED_REASONS.get(name);
}

/** One report entry per variant the chat write refused as over-long, keyed by the chat's source name. */
export function skippedChatRowsOf(rows: readonly BulkImportRefusedRow[]): ImportSkippedCard[] {
  return rows.map((row) => ({
    file: row.chat,
    reason: `message ${String(row.messageIndex + 1)}, swipe ${String(row.variantIdx + 1)}: its ${row.field} is ${String(row.chars)} characters, over the ${String(MESSAGE_TEXT_MAX_CHARS)}-character limit, so that swipe was not imported`,
  }));
}

/** One "not imported" line: the plane name + its one-line reason when known, else bare. */
function unhandledLine(name: string): string {
  const reason = unhandledReason(name);
  return reason === undefined ? `\`${name}\`` : `\`${name}\` — ${reason}`;
}

/** One report section: a heading + its lines, or a "None." placeholder so the reader sees it was checked. */
function section(title: string, lines: readonly string[]): string {
  const body = lines.length > 0 ? lines.map((l) => `- ${l}`).join("\n") : "_None._";
  return `## ${title}\n\n${body}\n`;
}

/** One imported preset's lossiness block, as ONE `section` entry: the preset that landed, then its unmapped
 *  fields as a NESTED list. The nesting is why this returns one multi-line string per preset rather than one
 *  string per line — `section` prefixes every entry with `- `, so per-line entries rendered as `-   - field`
 *  (a mangled list, caught only by reading the rendered markdown). A preset whose whole file mapped renders
 *  the reassuring "everything mapped" line rather than nothing at all — the operator has to be able to tell
 *  "landed whole" apart from "was never looked at". A preset that carried its own regex scripts (the ST
 *  presetManager extension field) gets the lift accounting nested under its head line, and a new preset the sections
 *  it gained for orbweaver's own slots. */
function presetNoteLines(report: ImportReport): string[] {
  const base = noteLines(report.presetNotes);
  return base.map((line, i) => {
    const note = report.presetNotes[i];
    if (note === undefined) {
      return line;
    }
    const nested = [
      ...(note.scriptsLifted + note.scriptsReused === 0
        ? []
        : [
            `${note.scriptsLifted + note.scriptsReused} regex script(s) → the script library, attached to this preset (${note.scriptsLifted} new, ${note.scriptsReused} matched existing rows)`,
          ]),
      ...(note.addedSections.length === 0 ? [] : [`sections added for orbweaver's own slots: ${note.addedSections.map((name) => `\`${name}\``).join(", ")}`]),
    ];
    // These lines nest under the preset's head line, exactly like the unmapped fields do.
    return [line, ...nested.map((entry) => `  - ${entry}`)].join("\n");
  });
}

/** The collision suffix an import took, as the report says it. */
function renamedSuffix(renamedFrom: string | null): string {
  return renamedFrom === null ? "" : ` — imported under a new name; you already have a different \`${renamedFrom}\``;
}

/** The shared renderer for a per-entity lossiness note (presets + themes carry the identical shape). */
function noteLines(notes: ImportReport["presetNotes"] | ImportReport["themeNotes"]): string[] {
  return notes.map((note) => {
    const head = `\`${note.name}\` (from \`${note.sourceFile}\`)${renamedSuffix(note.renamedFrom)}`;
    if (note.fields.length === 0) {
      return `${head} — everything mapped`;
    }
    const nested = note.fields.map((f) => `  - ${importNoteLine(f)}`).join("\n");
    return `${head} — ${note.fields.length} field(s) not imported:\n${nested}`;
  });
}

const entriesWord = (count: number): string => `${count} ${count === 1 ? "entry" : "entries"}`;

/** The SillyTavern activation fields a book's entries keep stored but inert (owner ruling: kept untouched, shown
 *  as not active yet), as a line suffix; empty when they keep none. */
function inertSuffix(note: ImportBookNote): string {
  const inert =
    note.inertFields.length === 0 ? "" : `; kept but not active yet: ${note.inertFields.map((f) => `\`${f.field}\` (${entriesWord(f.entries)})`).join(", ")}`;
  const seatless =
    note.seatlessSlots.length === 0
      ? ""
      : `; placed before or after the character, since that SillyTavern slot has no seat here (kept for a SillyTavern export): ${note.seatlessSlots.map((s) => `\`${s.slot}\` (${entriesWord(s.entries)})`).join(", ")}`;
  return `${inert}${seatless}`;
}

/** One line per standalone world book the run landed: where it landed, and the fields its entries keep inert. */
function worldLines(report: ImportReport): string[] {
  return report.worldNotes.map((note) => {
    const landed = note.created ? "new" : "already in your library";
    const head = `\`${note.name}\` — ${entriesWord(note.entries)}, ${landed}${renamedSuffix(note.renamedFrom)}${inertSuffix(note)}`;
    if (note.fields.length === 0) {
      return head;
    }
    return `${head}; ${note.fields.length} field(s) not imported:\n${note.fields.map((f) => `  - ${importNoteLine(f)}`).join("\n")}`;
  });
}

/** One line per card world book the run landed into its character, with the fields its entries keep inert. */
function cardBookLines(report: ImportReport): string[] {
  return report.cardBookNotes.map((note) => `\`${note.name}\` (from \`${note.file}\`) — ${entriesWord(note.entries)}${inertSuffix(note)}`);
}

/** The regex-plane accounting (the silent-gap sweep): every plane renders its count EVEN AT
 *  ZERO, so "read and empty" is distinguishable from "never looked at" — this exact plane used to vanish
 *  with no line at all (measured: 15 real preset-scoped scripts silently ignored on a measured run). */
function regexLines(report: ImportReport): string[] {
  const lines = [
    `Card-carried scripts (\`data.extensions.regex_scripts\`): ${report.cardRegexScriptsLifted + report.cardRegexScriptsReused} attached (${report.cardRegexScriptsLifted} new library rows, ${report.cardRegexScriptsReused} matched existing)`,
    `Preset-carried scripts (\`extensions.regex_scripts\` in a chat-completion preset): see each preset's own note above`,
    `Global scripts (\`settings.json#extension_settings.regex\`): found ${report.globalRegexScriptsFound} — ${report.globalRegexScriptsLifted} new library rows (global), ${report.globalRegexScriptsReused} matched existing`,
  ];
  lines.push(...report.globalRegexScriptNotes.map((note) => `Global script ${importNoteLine(note)}`));
  if (report.globalRegexSkippedReason !== null) {
    lines.push(`Global scripts NOT imported: ${report.globalRegexSkippedReason}`);
  }
  return lines;
}

/** The world NAME-LINK accounting (card `extensions.world` primary + `charLore` auxiliaries). */
function worldLinkLines(report: ImportReport): string[] {
  const lines = [`Book links attached by name: ${report.worldLinksAttached}`];
  for (const miss of report.worldLinksMissing) {
    lines.push(`\`${miss.character}\` names world book \`${miss.book}\` — no book of that name in this profile or your library (never near-matched)`);
  }
  if (report.worldLinksSkippedReason !== null) {
    lines.push(`Name-links NOT attached: ${report.worldLinksSkippedReason}`);
  }
  return lines;
}

const FOUND_LABELS: Readonly<Record<ImportPreviewKind, string>> = {
  characters: "Characters",
  chats: "Chat transcripts",
  personas: "Personas",
  worlds: "World books",
  presets: "Presets",
  themes: "Themes",
  backgrounds: "Background images",
  groups: "Group rooms",
  orphans: "Orphan chat directories (a placeholder character each)",
  documents: "Data Bank files",
  gallery: "Character gallery images",
};

/** What the folder holds, by kind: the same counts the dry run's preview lists. A rehearsal's write counts are
 *  zero by construction, so its banner says so. */
function foundLines(report: ImportReport): string[] {
  return [
    ...(report.dryRun
      ? [
          "",
          "> **DRY RUN — nothing was written.** Write outcomes are zero because no import wave ran.",
          "> Scanned entities and predicted character creates are read-only counts.",
        ]
      : []),
    "",
    "## Found in the folder",
    "",
    ...IMPORT_PREVIEW_KINDS.map((kind) => `- ${FOUND_LABELS[kind]}: ${report.found[kind]}`),
  ];
}

/** Render the import report as Markdown. `generatedAt` is epoch-ms (the run clock) → an ISO stamp header. */
export function formatImportReport(report: ImportReport, generatedAt: number): string {
  return [
    "# SillyTavern import report",
    "",
    `Generated: ${new Date(generatedAt).toISOString()}`,
    ...foundLines(report),
    "",
    "## Summary",
    "",
    `- Entities scanned: ${report.scanned}`,
    report.dryRun
      ? `- Predicted new characters (read-only match): ${report.changed}`
      : `- New canon written (characters + personas + chats + world books + presets + group rooms + Data Bank files + gallery images): ${report.changed}`,
    `- Cards skipped (could not import): ${report.skippedCards.length}`,
    `- World books imported: ${report.worldNotes.length} (${report.worldNotes.filter((n) => n.created).length} new, ${report.worldNotes.filter((n) => !n.created).length} already in your library)`,
    `- Presets imported: ${report.presetsImported} (${report.presetsCreated} new, ${report.presetsImported - report.presetsCreated} already in your library)`,
    `- Themes converted: ${report.themesImported} (${report.themesCreated} new, ${report.themesImported - report.themesCreated} already in your library)`,
    `- Background images imported: ${report.backgroundsImported}`,
    `- Group rooms imported: ${report.groupsImported} (${report.groupChatsImported} group transcript(s))`,
    `- Data Bank files imported: ${report.documentsImported}`,
    `- Character gallery images imported: ${report.galleryImagesImported}`,
    // The dedup-skip HEAL. Rendered even at zero: a re-run over an already-imported corpus writes no new
    // canon, so this is the ONLY line that can tell an operator the re-run did anything at all.
    `- Personas merged into an existing persona of the same name: ${report.personasMergedKeys.length}`,
    `- Existing rooms given their user persona (re-run repair): ${report.chatsPersonaHealed}`,
    "",
    section(
      "Cards skipped — NOT imported",
      report.skippedCards.map((c) => `\`${c.file}\` — ${c.reason}`),
    ),
    section(
      "Unreadable card files",
      report.unreadableCards.map((f) => `\`${f}\``),
    ),
    section("World books imported (SillyTavern activation settings are kept on each entry but not active yet)", worldLines(report)),
    section("Card world books landed with their character (SillyTavern activation settings are kept on each entry but not active yet)", cardBookLines(report)),
    section(
      "World books that failed to parse",
      report.unreadableWorlds.map((f) => `\`${f}\``),
    ),
    section(
      "Chats skipped (oversized)",
      report.skippedChats.map((f) => `\`${f}\``),
    ),
    section(
      "Chat swipes NOT imported (over the message length limit; the rest of the chat imported)",
      report.skippedChatRows.map((r) => `\`${r.file}\` — ${r.reason}`),
    ),
    section(
      "Orphan chat directories (no matching card — a placeholder character is minted; see the next section)",
      report.orphanChatDirs.map((d) => `\`${d}\``),
    ),
    section("Orphan chats imported (placeholder minted from the directory's own evidence, tagged `orphan import`)", [
      ...report.orphanImports.map(
        (o) => `\`${o.dir}\` → \`${o.characterName}\` (${o.chatsImported} chat(s)${o.created ? "" : "; placeholder already existed from a prior run"})`,
      ),
      ...report.orphanSkipped.map((o) => `\`${o.dir}\` — NOT imported: ${o.reason}`),
    ]),
    section("Characters skipped (skip-listed)", report.skippedCharacters),
    section(
      "Characters whose file name gives a handle another card already had (a chat folder of that name goes to the other card)",
      report.collidedCards.map((c) => `\`${c.file}\` — handle \`${c.handle}\``),
    ),
    section(
      "Chat folders paired to a character by name (no folder had the character's exact name)",
      report.fuzzyPairedDirs.map((d) => `\`${d.chatDir}\` → \`${d.handle}\``),
    ),
    section(
      "Character planes that did NOT land (the character imported)",
      report.cardNotes.map((n) => `\`${n.file}\` — ${n.reason}`),
    ),
    section(
      "Library tags that did NOT attach (the character imported without them)",
      report.skippedCardTags.map((t) => `\`${t.character}\` → \`${t.tag}\` — ${t.reason}`),
    ),
    section("Presets imported — what did NOT map", presetNoteLines(report)),
    section(
      "Preset files skipped — NOT imported",
      report.skippedPresets.map((p) => `\`${p.file}\` — ${p.reason}`),
    ),
    section(
      "Preset files that failed to parse",
      report.unreadablePresets.map((f) => `\`${f}\``),
    ),
    section("Regex scripts (cards · presets · global)", regexLines(report)),
    section("World book name-links (card `extensions.world` + `charLore`)", worldLinkLines(report)),
    section(
      "Data Bank files NOT imported",
      report.skippedDocuments.map((d) => `\`${d.file}\` — ${d.reason}`),
    ),
    section(
      "Data Bank files that imported without an attachment SillyTavern gave them",
      report.documentNotes.map((d) => `\`${d.file}\` — ${d.reason}`),
    ),
    section(
      "Character gallery files NOT imported",
      report.skippedGalleryImages.map((g) => `\`${g.file}\` — ${g.reason}`),
    ),
    section("Themes converted — what did NOT map", noteLines(report.themeNotes)),
    section(
      "Theme files NOT converted",
      report.skippedThemes.map((t) => `\`${t.file}\` — ${t.reason}`),
    ),
    section(
      "Background files NOT imported",
      report.skippedBackgrounds.map((b) => `\`${b.file}\` — ${b.reason}`),
    ),
    section(
      "Appearance settings taken from ST `power_user`",
      report.appearanceKeysApplied.map((k) => `\`${k}\``),
    ),
    section(
      "Groups skipped — NO room created",
      report.skippedGroups.map((g) => `\`${g.group}\` — ${g.reason}`),
    ),
    section(
      "Group members skipped (the room still imported without them)",
      report.skippedGroupMembers.map((m) => `\`${m.group}\` → \`${m.member}\` — ${m.reason}`),
    ),
    section(
      "Group speakers that could NOT be told apart (two seated cards share one display name)",
      report.ambiguousSpeakerNames.map(
        (a) =>
          `\`${a.group}\` — ${a.seats} seated cards are called \`${a.name}\`, so a transcript line naming only "${a.name}" (an older export with no card filename on the line) was left to the room's primary rather than assigned to one of them`,
      ),
    ),
    section(
      "Group members SillyTavern had disabled (seated MUTED — the flag travelled)",
      report.seatedDisabledMembers.map(
        (m) => `\`${m.group}\` → \`${m.member}\` — seated in the room with its mute ON, exactly as ST had it; un-mute it in the room to hear from it`,
      ),
    ),
    section(
      "Group definitions that failed to parse",
      report.unreadableGroups.map((f) => `\`${f}\``),
    ),
    section(
      "Group transcripts a group claimed but that could not be read",
      report.missingGroupChats.map((f) => `\`${f}\``),
    ),
    section(
      "Persona avatars named in settings.json with no file in the avatar folder (the persona imported without art)",
      report.missingPersonaAvatars.map((f) => `\`${f}\``),
    ),
    section(
      "Persona avatars NOT imported (the persona imported without art)",
      report.skippedPersonaAvatars.map((a) => `\`${a.file}\` — ${a.reason}`),
    ),
    section(
      "Chat-bound persona picks that did NOT resolve (the chat imported; only the pick was dropped)",
      report.unresolvedPinnedPersonas.map((p) => `\`${p.chat}\` → persona \`${p.persona}\` — no persona of that name in this import or your library`),
    ),
    section(
      "Directories the importer could only read PART of (entry ceiling — everything past the count was NOT examined)",
      report.truncatedDirs.map((t) => `\`${t.dir}\` — ${t.total} entries found, only the first ${t.kept} were read (the rest did NOT import)`),
    ),
    section("ST profile planes NOT imported (no importer yet)", report.unhandled.map(unhandledLine)),
    section(
      "settings.json sections NOT (fully) imported (personas, library tags, the chat-completion preset, global regex scripts and charLore are read today)",
      report.unhandledSettings.map(unhandledLine),
    ),
  ].join("\n");
}
