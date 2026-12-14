// The lore entry mapper (D376): one SillyTavern `character_book` entry to the `world_entries` columns and metadata and
// back, and the entry identity every book identity reads. A card's embedded book and a standalone world file both run
// their entries through it, so the two converge on one entry normalization. Pure: no DB, no I/O.

import { characterBookEntryFields } from "@orb/contracts/character";
import type { ImportFieldNote } from "@orb/contracts/import";
import type { BulkImportLoreEntryInput } from "@orb/contracts/world-info";
import { isPlainObject } from "@orb/kit/guards";
import { MAX_INJECTION_DEPTH } from "@orb/kit/injection";
import { messageRoleFromSt, messageRoleToSt } from "@orb/kit/message-role";
import type { EntryPosition, StSeatlessPosition } from "@orb/kit/world-info";
import {
  ANCHOR_POSITIONS,
  ENTRY_POSITIONS,
  entryPositionOfStSlot,
  inertActivationFields,
  resolveEntryInjection,
  resolveEntryKeyMode,
  resolveEntryPosition,
  resolveEntryScope,
  resolveEntryStSlot,
  ST_SEATLESS_POSITIONS,
  ST_SLOT_METADATA_KEY,
  ST_SLOT_OF_ENTRY_POSITION,
  ST_WORLD_INFO_POSITION,
} from "@orb/kit/world-info";
import { readFields, readsAs } from "#primitives/serde/lib";

function firstNonEmpty(...vals: string[]): string | null {
  return vals.find((v) => v.trim().length > 0) ?? null;
}

const bookEntryRead = characterBookEntryFields.partial();

/** One attached lore entry projected for the OUT mapper. Carries the full round-trip payload — typed
 *  columns PLUS the preserved `metadata` blob — so import → export → reimport doesn't strip
 *  `constant` / `position` / vendor extensions. */
export type ExportWorldEntry = Readonly<Omit<BulkImportLoreEntryInput, "description" | "keys" | "metadata">> & {
  readonly keys: string[];
  // A stored row's metadata as a read carries it: parsed, not narrowed for the column.
  readonly metadata: Readonly<Record<string, unknown>> | null;
};

// ST's at-depth directive lives under `extensions.position = 4` with a sibling `depth`/`role` (the
// world-info-at-depth encoding).
const ST_POSITION_AT_DEPTH = ST_WORLD_INFO_POSITION.atDepth;
// The card book's V2 position string, as SillyTavern's own card writer spells it from the numeric slot
// (`convertWorldInfoToCharacterBook`, src/endpoints/characters.js in SillyTavern): only before-character is `before_char`.
const ST_CARD_POSITION_BEFORE = "before_char";
const ST_CARD_POSITION_AFTER = "after_char";

function storedBucket(meta: Readonly<Record<string, unknown>>): EntryPosition | null {
  return ENTRY_POSITIONS.find((position) => position === meta["position"]) ?? null;
}

/** The numeric SillyTavern slot one stored entry fills: at-depth for an inject directive; the slot the import
 *  kept while the entry still sits in the bucket it was placed in; else the slot of its seat. */
function stWorldPosition(meta: Readonly<Record<string, unknown>>, injects: boolean): number {
  if (injects) {
    return ST_POSITION_AT_DEPTH;
  }
  const kept = resolveEntryStSlot(meta);
  const stored = storedBucket(meta);
  return kept !== null && kept.placed === stored
    ? ST_WORLD_INFO_POSITION[kept.slot]
    : ST_WORLD_INFO_POSITION[ST_SLOT_OF_ENTRY_POSITION[resolveEntryPosition(meta)]];
}

/** The typed columns of one lore entry, as every identity reads them. */
export type LoreEntryIdentityInput = Readonly<Omit<BulkImportLoreEntryInput, "keys" | "metadata">> & {
  readonly keys: BulkImportLoreEntryInput["keys"] | null;
  readonly metadata: unknown;
};

/** The metadata keys that are identity on their own: the engine's, never the lossless residue of the source. */
const ENTRY_IDENTITY_METADATA_KEYS = ["scopeMode", "keyMode", "position", "inject"] as const;

/** One lore entry reduced to what decides identity: the typed columns, the engine's own metadata keys, and
 *  the SillyTavern activation fields the entry keeps inert (`inertActivationFields`, which answers only a
 *  field set to a non-default value, so a missing field equals its ST default and an export that writes the
 *  default does not change the hash). The rest of the stored metadata is the lossless residue of the raw
 *  entry, and an export writes the normalized spellings of fields the source never carried (`enabled`,
 *  `constant`, `use_regex`, `extensions`), so a residue-keyed identity would make every export a different
 *  book; `keys` collapses empty→null the way the writer's column does. The embedded-book half of
 *  `cardImportHash` and the world-info dedup both read this. */
export function loreEntryIdentity(entry: LoreEntryIdentityInput): Record<string, unknown> {
  const raw = isPlainObject(entry.metadata) ? entry.metadata : {};
  const metadata: Record<string, unknown> = {};
  for (const key of ENTRY_IDENTITY_METADATA_KEYS) {
    if (raw[key] !== undefined) {
      metadata[key] = raw[key];
    }
  }
  // A kept ST activation value is the owner's data (it is shown as kept, not active): an edit to it in
  // SillyTavern is a different book.
  for (const { field, value } of inertActivationFields(raw)) {
    metadata[field] = value;
  }
  return {
    title: entry.title,
    description: entry.description,
    content: entry.content,
    keys: entry.keys !== null && entry.keys.length > 0 ? [...entry.keys] : null,
    enabled: entry.enabled,
    priority: entry.priority,
    ignoreBudget: entry.ignoreBudget,
    metadata: Object.keys(metadata).length > 0 ? metadata : null,
  };
}

// A stored entry's metadata is its whole source entry, so a field the entry schema types can sit there as the source
// spelled it. The export writes such a field only when its own schema reads it (the import named the drop), so a
// malformed source value never refuses the export.
function carriedEntryFields(meta: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const fields = Object.entries(characterBookEntryFields.shape);
  return Object.fromEntries(
    Object.entries(meta).filter(([key, value]) => {
      const schema = fields.find(([field]) => field === key)?.[1];
      return schema === undefined || readsAs(schema, value);
    }),
  );
}

/** One lore entry on the `character_book` entry wire, the shape a standalone SillyTavern world file adapts. The entry's
 *  metadata blob is the base, so unknown ST fields ride through a round-trip, and the typed columns override the keys
 *  they own. A depth-injecting entry is re-encoded into ST's `{position:4, depth, role}` (role through the bimap);
 *  `constant` derives from the resolved scope (`always` ⇒ `true`, the keyless-always-on heuristic vanilla ST needs to
 *  fire a keyless entry). This is the one place the at-depth encoding is written. */
export function exportBookEntry(entry: ExportWorldEntry): Record<string, unknown> {
  const meta: Readonly<Record<string, unknown>> = entry.metadata ?? {};
  const scope = resolveEntryScope(meta, entry.keys.length > 0);
  const inject = resolveEntryInjection(meta);
  const { [ST_SLOT_METADATA_KEY]: _kept, ...carried } = carriedEntryFields(meta);
  const baseExtensions = isPlainObject(meta["extensions"]) ? meta["extensions"] : {};
  const position = stWorldPosition(meta, inject !== null);
  const stored = storedBucket(meta);
  // SillyTavern reads the slot from `extensions` first (`convertCharacterBook`, public/scripts/world-info.js), and an
  // outlet entry fires only with its outlet name.
  const outletName = position === ST_WORLD_INFO_POSITION.outlet && typeof meta["outletName"] === "string" ? { ["outlet_name"]: meta["outletName"] } : {};
  const extensions = {
    ...baseExtensions,
    position,
    ...outletName,
    ...(inject === null ? {} : { depth: inject.depth, role: messageRoleToSt(inject.role) }),
  };
  return {
    ...carried,
    // Written only for a stored bucket, so an entry that names none re-imports naming none and keeps its identity.
    ...(stored === null ? {} : { position: stored === "before" ? ST_CARD_POSITION_BEFORE : ST_CARD_POSITION_AFTER }),
    keys: entry.keys,
    content: entry.content,
    enabled: entry.enabled,
    insertion_order: entry.priority,
    comment: entry.title,
    constant: scope === "always",
    // The V3 key-compile flag, re-derived from the RESOLVED mode (the `constant` precedent) so an entry whose
    // keys are patterns says so on the wire even if the stored blob only carries orb's `keyMode`.
    use_regex: resolveEntryKeyMode(meta) === "regex",
    ...(entry.ignoreBudget ? { ignoreBudget: true } : {}),
    extensions,
  };
}

// The IN half, the inverse of exportBookEntry.

/** The `world_entries` column projection derived from ONE ST `character_book` entry (everything but the
 *  `metadata` blob, which {@link loreEntryMetadata} builds). `keys` keeps its string items (ST keys are
 *  free-form JSON); the writer null-collapses an empty list to honor the `world_entries.keys` NULL-vs-`[]`
 *  asymmetry. `title`/`description`/`content`/`enabled`/`priority`/`ignoreBudget` mirror the typed columns. */
export type LoreEntryColumns = Readonly<Omit<BulkImportLoreEntryInput, "metadata" | "keys">> & { readonly keys: string[] };

/** The title of a lore entry that carries no comment, name or key. */
export const UNTITLED_LORE_ENTRY_TITLE = "Untitled";

/** Project one ST `character_book` entry → the `world_entries` typed columns, each read through the entry schema; a
 *  field that fails it drops to its default and is named in `notes` under `at`. ST uses `comment` (falling back to
 *  `name`, then the first key) as the author-facing memo → our `title`; when `comment` differs from the resolved
 *  title it is ALSO kept as `description` (lossless). `insertion_order` → `priority`. */
export function readLoreEntry(entry: Readonly<Record<string, unknown>>, at: string, notes: ImportFieldNote[]): LoreEntryColumns {
  const read = readFields(bookEntryRead, (key) => ({ value: entry[key], field: `${at}.${key}`, notes, heal: key === "keys" ? "items" : undefined }));
  const keys = read.keys ?? [];
  const comment = read.comment ?? "";
  const title = firstNonEmpty(comment, read.name ?? "", keys[0] ?? "") ?? UNTITLED_LORE_ENTRY_TITLE;
  return {
    title,
    // `comment` doubles as the memo only when it is NOT already the title (else a null description).
    description: comment.length > 0 && comment !== title ? comment : null,
    content: read.content ?? "",
    keys,
    enabled: read.enabled ?? true,
    priority: read["insertion_order"] ?? 0,
    // App-specific field round-tripped through export (vanilla ST cards never carry it → false).
    ignoreBudget: read.ignoreBudget === true,
  };
}

/** Map ST's world-info `position` onto the seat it is (or `null` = no seat). ST spells the field THREE
 *  incompatible ways, all of which collide with orb's `metadata.position` enum at the write seam if passed
 *  through raw:
 *    • the chara_card_v2 string enum (`before_char` / `after_char`) — embedded card books;
 *    • ST's numeric `WORLD_INFO_POSITION` (0 before-char · 1 after-char · 2 AN-top · 3 AN-bottom ·
 *      4 at-depth · 5 EM-top · 6 EM-bottom · 7 outlet) — native standalone `worlds/*.json` entries, and the
 *      `extensions.position` of a card entry, which ST reads first;
 *    • our own already-normalized seat names (a re-import of an orb export — the fixpoint).
 *  At-depth (4) is not a seat — it becomes an `inject` directive (below) — and the outlet has none, so both
 *  return `null` here; an empty string / unknown value also returns `null` so the entry carries no `position`
 *  at all. */
function orbEntryPositionFromSt(entry: Record<string, unknown>, rawPosition: unknown): EntryPosition | null {
  // A card entry's before or after slot is spelled by its top-level string, which an export writes only for a stored
  // bucket, so an entry that names none re-imports naming none and keeps its identity. `extensions.position` decides
  // alone for the seats that string cannot spell.
  const ext = isPlainObject(entry["extensions"]) ? entry["extensions"] : undefined;
  const extSeat = entryPositionOfStSlot(ext?.["position"]);
  if (extSeat !== null && !ANCHOR_POSITIONS.some((anchor) => anchor === extSeat)) {
    return extSeat;
  }
  const seat = entryPositionOfStSlot(rawPosition);
  if (seat !== null) {
    return seat;
  }
  if (rawPosition === ST_CARD_POSITION_BEFORE) {
    return "before";
  }
  if (rawPosition === ST_CARD_POSITION_AFTER) {
    return "after";
  }
  return ENTRY_POSITIONS.find((position) => position === rawPosition) ?? null;
}

/** The seatless SillyTavern slot an ST entry names numerically (its card `extensions.position`, else a native world
 *  entry's top-level `position`), or null when it names a slot this model holds or none. */
function stSeatlessSlot(entry: Record<string, unknown>, rawPosition: unknown): StSeatlessPosition | null {
  const ext = isPlainObject(entry["extensions"]) ? entry["extensions"] : undefined;
  const numeric = [ext?.["position"], rawPosition].find((value) => typeof value === "number" && Number.isInteger(value));
  return ST_SEATLESS_POSITIONS.find((slot) => ST_WORLD_INFO_POSITION[slot] === numeric) ?? null;
}

/** Resolve an at-depth `inject` directive from an ST entry, or `null` when it is not at-depth. At-depth is
 *  ST's `extensions.position:4` (embedded chara_card book) or a top-level numeric `position:4` (native ST
 *  world-info entry); `depth`/`role` sit beside whichever encoding carried it (role via the message-role
 *  bimap). A missing, invalid or over-cap depth ⇒ no directive (the entry renders into the system half). */
function stEntryInjectDirective(entry: Record<string, unknown>, rawPosition: unknown): Record<string, unknown> | null {
  const ext = isPlainObject(entry["extensions"]) ? entry["extensions"] : undefined;
  const atDepth = Number(ext?.["position"]) === ST_POSITION_AT_DEPTH || Number(rawPosition) === ST_POSITION_AT_DEPTH;
  if (!atDepth) {
    return null;
  }
  const depth = Number(ext?.["depth"] ?? entry["depth"]);
  // A depth past the injection cap is as unusable as a negative one: no directive, as the persona import reads it.
  if (!(Number.isInteger(depth) && depth >= 0 && depth <= MAX_INJECTION_DEPTH)) {
    return null;
  }
  const role = messageRoleFromSt(ext?.["role"] ?? entry["role"]);
  return { depth, ...(role !== null ? { role } : {}) };
}

/** Build the stored `world_entries.metadata` blob: the WHOLE original ST entry (lossless — `exportBookEntry`
 *  reads it back as the base) EXCEPT `position` (normalized, see below), PLUS the runtime fields derived from
 *  ST's encoding when absent:
 *    • `constant: true` → `scopeMode: "always"` — the runtime reads `scopeMode`, NOT `constant`, so a KEYED
 *      constant entry would otherwise silently demote to keyword scope on import (load-bearing).
 *    • `position` NORMALIZED to orb's seat enum via {@link orbEntryPositionFromSt} — the raw ST
 *      value (v2 string, numeric 0-7, or empty) would otherwise fail `metadata.position` at the write seam
 *      (the whole book import aborts). At-depth / outlet / unknown ⇒ the key is omitted entirely.
 *    • at-depth `{depth, role}` → `metadata.inject` (role via the `@orb/kit/message-role` bimap), read from
 *      ST's `extensions.position:4` (embedded card book) OR a top-level numeric `position:4` (native ST
 *      world-info entry), with `depth`/`role` beside whichever. 4 is ST's `WORLD_INFO_POSITION.atDepth`.
 *  An explicit `scopeMode`/`inject`/`position` already on the entry (a re-import of our OWN export) WINS
 *  (idempotent — `before`/`after` pass through, `inject` short-circuits). */
export function loreEntryMetadata(entry: Record<string, unknown>): Record<string, unknown> {
  // `position` is normalized (not passed through raw), so drop the source key from the lossless base and
  // re-add only a valid orb value — a `delete` would trip `performance/noDelete`.
  const { position: rawPosition, [ST_SLOT_METADATA_KEY]: _forged, ...rest } = entry;
  const meta: Record<string, unknown> = { ...rest };
  if (meta["scopeMode"] === undefined && entry["constant"] === true) {
    meta["scopeMode"] = "always";
  }
  const orbPosition = orbEntryPositionFromSt(entry, rawPosition);
  if (orbPosition !== null) {
    meta["position"] = orbPosition;
  }
  const slot = stSeatlessSlot(entry, rawPosition);
  if (slot !== null) {
    meta[ST_SLOT_METADATA_KEY] = { slot, placed: orbPosition };
  }
  if (meta["inject"] === undefined) {
    const inject = stEntryInjectDirective(entry, rawPosition);
    if (inject !== null) {
      meta["inject"] = inject;
    }
  }
  if (meta["keyMode"] === undefined && entry["use_regex"] === true) {
    meta["keyMode"] = "regex";
  }
  return meta;
}
