// verb: upsertEntries — the SHARED, hand-edit-safe machine-writer bulk upsert (D58 satellite; D59
// /02 §7, /03 §1; CC-D). The ONE home the chat agents keeper, the rpg lorebook upkeep, and the D46 automation
// writer all inject — none forks a compare/parse copy. Upserts entries by (bookId, title): an existing entry
// with the same title is UPDATED in place (a keeper re-run over the same span replaces its own entry), a new
// title is INSERTED. The hand-edit belt: an existing entry whose CURRENT content no longer hashes to the
// `metadata.provenance.contentHash` the writer last stamped was curated by a human — it is SKIPPED (the host's hand
// always wins). Caller policy (caps, merge-mode, span-stamped titles, mark advance) stays with the caller; the
// SKIP semantic lives here so every consumer inherits it. The SEAT is guarded the same way: the writer stamps the
// seat it last wrote into `provenance.position`, an insert takes the writer's seat, and an update takes it only while the
// stored `metadata.position` still equals that stamp. A seat the host moved is the host's: the re-write replaces the
// content it owns and leaves the seat. A writer that reads a chat stamps the message range it distilled the entry from
// into `provenance.span`, and an update replaces it. Keyed entries fire through the normal keyword match.
// WITHIN ONE REQUEST the title key holds too: the by-title map is folded forward after every write, so a
// repeated title updates the row the earlier input left rather than inserting a second row under one key.

import type { EntryView, LoreEntryProvenance, UpsertLoreEntryInput, WorldInfoScope } from "@orb/contracts/world-info";
import { entryMetadataSchema, narrowEntryMetadata } from "@orb/contracts/world-info";
import { worldEntries } from "@orb/db";
import { batchMany } from "@orb/db/query";
import type { ChatId, WorldBookId, WorldEntryId } from "@orb/kit/ids";
import { UnreadableJsonText } from "@orb/kit/json";
import type { EntryPosition } from "@orb/kit/world-info";
import { resolveEntryScope } from "@orb/kit/world-info";
import { eq } from "drizzle-orm";
import { sha256Hex } from "#primitives/content-hash";
import { WorldInfoNotFoundError } from "#src/domain/world-info/contract/errors.ts";
import type { UpsertEntriesParams } from "#src/domain/world-info/contract/params.ts";
import type { WorldInfoContext, WorldInfoService } from "#src/domain/world-info/contract/service.ts";
import { listBookEntries, listChatIdsForBook, loadOwnedBook, stampEntriesChanged } from "#src/domain/world-info/persistence/queries.ts";

type EntryRow = Awaited<ReturnType<typeof listBookEntries>>[number];

/** One upsert's disposition + (for emits) the entry id & derived scope, plus the row as this write LEFT it —
 *  the next input naming the same title upserts against `row`, not against the pre-request snapshot (see the
 *  fold in the verb below). `insert` / `update` = a write happened; `skip` = the hand-edit guard fired (a
 *  human curated it), and its `row` is the untouched prior, so a repeat of that title skips again. The
 *  3-state axis is inlined on the property (no cross-file consumer — no importable-tuple obligation). */
interface UpsertOutcome {
  readonly outcome: "insert" | "update" | "skip";
  readonly entryId: WorldEntryId;
  readonly scope: WorldInfoScope;
  readonly row: EntryRow;
}

/** The writer's seat as an optional field: an absent choice adds no key, so a stored seat or stamp stays as it is. */
function seatField(position: EntryPosition | undefined): { readonly position?: EntryPosition } {
  return position === undefined ? {} : { position };
}

function storedMetadata(prior: EntryRow): EntryView["metadata"] {
  return entryMetadataSchema.nullable().catch(null).parse(prior.metadata);
}

/** True when a prior entry was hand-edited since the writer last stamped it (stored hash ≠ current content). */
function handEdited(prior: EntryRow): boolean {
  const storedHash = storedMetadata(prior)?.provenance?.contentHash;
  return storedHash !== undefined && sha256Hex(prior.content) !== storedHash;
}

/** True when the host moved a prior entry's seat since the writer last stamped it (stored seat ≠ stamped seat).
 *  An entry written before the stamp carried a seat has none, and a seat on it can only be the host's. */
function seatMoved(prior: EntryRow): boolean {
  const stored = storedMetadata(prior);
  return stored?.position !== stored?.provenance?.position;
}

/** The stamp and the seat a write leaves: the writer's seat on an insert and on an update the host has not moved,
 *  otherwise whatever is stored. The stamp always names the seat the writer last wrote, never the host's. */
function stampAndSeat(
  input: UpsertLoreEntryInput,
  prior: EntryRow | undefined,
): { readonly provenance: LoreEntryProvenance; readonly seat: { readonly position?: EntryPosition } } {
  const contentHash = sha256Hex(input.content);
  const span = input.span === undefined ? {} : { span: input.span };
  const stamped = prior === undefined ? undefined : storedMetadata(prior)?.provenance?.position;
  if (prior !== undefined && seatMoved(prior)) {
    return { provenance: { contentHash, ...seatField(stamped), ...span }, seat: {} };
  }
  const position = input.position ?? stamped;
  return { provenance: { contentHash, ...seatField(position), ...span }, seat: seatField(input.position) };
}

/** Upsert ONE entry, hand-edit-safe. Returns the outcome + (for emits) the entry id & derived scope. */
async function upsertOne(
  ctx: WorldInfoContext,
  args: { bookId: WorldBookId; input: UpsertLoreEntryInput; prior: EntryRow | undefined; at: number },
): Promise<UpsertOutcome> {
  const { bookId, input, prior, at } = args;
  const keys = input.keys.length > 0 ? [...input.keys] : null;

  if (prior !== undefined) {
    // Stored metadata that is not JSON hides whether a human curated the entry, and merging the stamp into it would
    // replace the bytes, so the entry is left as it is.
    const priorMetadata = prior.metadata;
    if (priorMetadata instanceof UnreadableJsonText || handEdited(prior)) {
      return { outcome: "skip", entryId: prior.id, scope: "keyword", row: prior };
    }
    const { provenance, seat } = stampAndSeat(input, prior);
    const metadata = narrowEntryMetadata({ ...priorMetadata, provenance, ...seat });
    await ctx.db.batch(
      batchMany([
        ctx.db.update(worldEntries).set({ content: input.content, keys, enabled: true, metadata, updatedAt: at }).where(eq(worldEntries.id, prior.id)),
        stampEntriesChanged(ctx.db, bookId, at),
      ]),
    );
    const row = { ...prior, content: input.content, keys, enabled: true, metadata, updatedAt: at };
    return { outcome: "update", entryId: prior.id, scope: resolveEntryScope(metadata, keys !== null), row };
  }

  const { provenance, seat } = stampAndSeat(input, undefined);
  const metadata = narrowEntryMetadata({ provenance, ...seat });
  const row: EntryRow = {
    id: ctx.newEntryId(),
    worldBookId: bookId,
    title: input.title,
    description: null,
    content: input.content,
    keys,
    enabled: true,
    priority: 0,
    ignoreBudget: false,
    metadata,
    createdAt: at,
    updatedAt: at,
  };
  await ctx.db.batch(batchMany([ctx.db.insert(worldEntries).values(row), stampEntriesChanged(ctx.db, bookId, at)]));
  return { outcome: "insert", entryId: row.id, scope: resolveEntryScope(metadata, keys !== null), row };
}

/** Fan `wiEntryAttached` out over every chat the book is attached to (pool-freshness — a keeper entry must be
 *  able to fire in a later turn's WI match). Empty fan-out is correct for an unattached book. */
async function emitEntry(
  emitWiEvent: WorldInfoContext["emitWiEvent"],
  chatIds: readonly ChatId[],
  entry: { readonly entryId: WorldEntryId; readonly scope: WorldInfoScope; readonly automationDepth: number },
): Promise<void> {
  for (const chatId of chatIds) {
    await emitWiEvent({ type: "wiEntryAttached", chatId, surface: "chat", ...entry });
  }
}

export function createUpsertEntries(ctx: WorldInfoContext): WorldInfoService["upsertEntries"] {
  return async ({ principal, bookId, entries, automationDepth }: UpsertEntriesParams) => {
    const ownerId = principal.userId;
    const book = await loadOwnedBook(ctx.db, ownerId, bookId);
    if (book === undefined) {
      throw new WorldInfoNotFoundError("world_book", bookId);
    }

    const byTitle = new Map((await listBookEntries(ctx.db, bookId)).map((row: EntryRow) => [row.title, row]));
    const chatIds = await listChatIdsForBook(ctx.db, bookId);
    const at = ctx.now();
    let landed = false;

    for (const input of entries) {
      const { outcome, entryId, scope, row } = await upsertOne(ctx, { bookId, input, prior: byTitle.get(input.title), at });
      // FOLD THE MAP FORWARD. `title` IS the upsert key inside the book (contracts/world-info,
      // `UpsertLoreEntryInput`), so two inputs carrying one title are two writes to ONE key and the second
      // must land on the row the first just wrote. Against the pre-request snapshot alone both saw
      // `prior === undefined` and INSERTED, minting two rows under one key. An IMPORTED book may already hold
      // two rows under one title (entries are keyed by id there; a SillyTavern comment is never unique), and
      // this keyed stream then lands on the newest of them — last-write-wins is what a keyed upsert means,
      // and its callers have no per-entry error channel to refuse through.
      byTitle.set(input.title, row);
      if (outcome === "skip") {
        continue;
      }
      landed = true;
      await emitEntry(ctx.emitWiEvent, chatIds, { entryId, scope, automationDepth });
    }

    if (landed) {
      ctx.emitUserEvent(ownerId, { type: "worldInfoChanged", bookId });
      // The ROOM plane (entity→room bridge §3.6) — inside the same "something actually landed" guard: a run
      // that skipped every hand-edited entry wrote nothing, so there is no assembly change to announce.
      ctx.emit({ type: "world-info.updated", bookId, automationDepth });
    }
  };
}
