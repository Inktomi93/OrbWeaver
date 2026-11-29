// domain/character/persistence/queries — all read access for the feature. Every owner read is scoped in
// the WHERE (never a post-filter). `cardOf` narrows JSON columns through the parse-seam: greetings/
// depthPrompt/extensions/refinery are nullable (corrupt ⇒ null). The card projection carries NO regexScripts
// (D121-E — they are library rows behind `character_regex_scripts`; only the serde boundary re-embeds them).

import { ASSET_UPLOAD_REFUSAL_CODES, isPictureAsset } from "@orb/contracts/assets";
import type {
  CharacterCard,
  CharacterDetail,
  CharacterListCursor,
  CharacterListSort,
  CharacterSummary,
  CharacterTagGroupCensus,
  StoredCardBlob,
} from "@orb/contracts/character";
import {
  cardDepthPromptSchema,
  characterProvenanceOf,
  characterSummarySchema,
  greetingsColumnSchema,
  refinerySignalsSchema,
  storedCardBlobSchema,
} from "@orb/contracts/character";
import type { TagView } from "@orb/contracts/tag";
import type { ThemeBackground } from "@orb/contracts/theme";
import { canonicalBackgroundSource, themeBackgroundSchema, themeOverrideSchema } from "@orb/contracts/theme";
import type { Db } from "@orb/db";
import { assets, characterSnapshots, characterSummaries, characters, characterTags, chatParticipants, chats, tags } from "@orb/db";
import { chatRecencyExpr, chunkRows, escapeLikeTerm, loadAssetKinds, memberVisibleChatScope, parseStringArrayColumn } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { DomainOperationError } from "@orb/kit/errors";
import type { AssetId, CharacterHandle, CharacterId, CharacterSnapshotId, ChatId, TagId, UserId } from "@orb/kit/ids";
import { jsonObjectSchema } from "@orb/kit/json";
import type { SQL } from "drizzle-orm";
import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, isNull, lt, not, or, sql } from "drizzle-orm";
import type { WithSubqueryWithSelection } from "drizzle-orm/sqlite-core";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { addSpanEvent } from "#foundation/observability";
import { AssetNotFoundError } from "../contract/errors.ts";
import type { CharacterListFilter, StampImportIdentityParams } from "../contract/params.ts";
import type { SnapshotSummary } from "../contract/results.ts";

const LIMIT_ONE = 1;

type CharacterRow = typeof characters.$inferSelect;
type AssetRow = typeof assets.$inferSelect;

const depthPromptParser = cardDepthPromptSchema.nullable().catch(null);
// The refinery-signals READ heal — FIELD-LEVEL, never whole-object : the two
// halves have independent producers (score runs stamp `score`, analyze runs stamp `analysis`), so one
// arm's drift must never wipe the other. The measured pre-fix failure: `{score: 8, analysis: <legacy>}`
// healed to null — the stamped score DELETED on read, silently. Each arm now heals to null OBSERVABLY
// (D112 banned-silent-fork; `addSpanEvent` is a no-op outside an active span), and the outer catch
// survives only for the not-an-object / null-column case. The contracts schema stays STRICT (it is the
// validity authority — the 1-10 score tightening landed in the SAME change as this split, the pass's
// ordering condition).
// Module-private since the stamp op stopped reading it: the merge is a SQL `json_set` on one path now, so
// `cardOf` (below) is the only reader of the read-heal.
const refinerySignalsReadParser = z
  .object({
    score: refinerySignalsSchema.shape.score.catch(() => {
      addSpanEvent("character.refinery.heal", { arm: "score" });
      return null;
    }),
    analysis: refinerySignalsSchema.shape.analysis.catch(() => {
      addSpanEvent("character.refinery.heal", { arm: "analysis" });
      return null;
    }),
  })
  .strip()
  .nullable()
  .catch(null);
const extensionsParser = jsonObjectSchema.nullable().catch(null);
const residualDataParser = jsonObjectSchema.nullable().catch(null);

interface CharacterWithAvatar {
  readonly character: CharacterRow;
  readonly avatar: AssetRow | null;
}

/** A supplied avatar asset must belong to the caller — FK alone proves existence, never ownership. */
async function ensureAssetOwned(db: Db, ownerId: UserId, assetId: AssetId): Promise<void> {
  const rows = await db.select({ ownerId: assets.ownerId }).from(assets).where(eq(assets.id, assetId)).limit(LIMIT_ONE);
  if (rows[0]?.ownerId !== ownerId) {
    throw new AssetNotFoundError(assetId);
  }
}

/** An avatar field may point only at the caller's own asset of a picture kind: its readers draw it as an image. A
 *  foreign or absent asset reads as not found; one of another kind is refused with its code. Every avatar writer
 *  checks through here, the backfill relink included. */
export async function ensureAvatarAssets(db: Db, ownerId: UserId, assetIds: readonly AssetId[]): Promise<void> {
  if (assetIds.length === 0) {
    return;
  }
  const rows = await db
    .select({ id: assets.id, mime: assets.mime })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), inArray(assets.id, [...new Set(assetIds)])));
  const kinds = await loadAssetKinds(db, assetIds);
  for (const assetId of assetIds) {
    const row = rows.find(({ id }) => id === assetId);
    if (row === undefined) {
      throw new AssetNotFoundError(assetId);
    }
    const held = kinds.get(assetId) ?? [];
    if (!isPictureAsset({ kinds: held, mime: row.mime })) {
      throw new DomainOperationError(ASSET_UPLOAD_REFUSAL_CODES.notAnImage, `an avatar must be a picture; asset ${assetId} is a ${held.join(", ")} asset`);
    }
  }
}

export async function ensureAvatarAsset(db: Db, ownerId: UserId, assetId: AssetId): Promise<void> {
  await ensureAvatarAssets(db, ownerId, [assetId]);
}

/** BG-C ownership belt for a card's carried background (`characters.background_override`): a surviving asset ref
 *  (⇒ `kind:"asset"`) must be the caller's OWN asset — a foreign `assetId` would GC-root someone else's blob
 *  through the JSON live-source (`background_override` is not an FK column, so nothing else gates it). Canonicalizes
 *  first, so a non-asset kind carrying a stray/smuggled `assetId` is a no-op (the ref is emptied on persist). The
 *  `ensureAssetOwned` twin for the carried-background source (the avatar-FK precedent). */
export async function ensureBackgroundOverrideOwned(db: Db, ownerId: UserId, backgroundOverride: ThemeBackground | null | undefined): Promise<void> {
  if (backgroundOverride === null || backgroundOverride === undefined) {
    return;
  }
  const source = canonicalBackgroundSource(backgroundOverride);
  if (source.assetId !== "") {
    await ensureAssetOwned(db, ownerId, source.assetId);
  }
}

/** One owned character + its avatar, or undefined when not found / not the caller's. */
export async function loadOwnedCharacterWithAvatar(db: Db, ownerId: UserId, characterId: CharacterId): Promise<CharacterWithAvatar | undefined> {
  const rows = await db
    .select({ character: characters, avatar: assets })
    .from(characters)
    .leftJoin(assets, eq(characters.avatarAssetId, assets.id))
    .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId)))
    .limit(LIMIT_ONE);
  return rows[0];
}

interface ListOwnedPageInput extends CharacterListFilter {
  readonly ownerId: UserId;
  readonly limit: number;
  readonly sort: CharacterListSort;
  readonly cursor: CharacterListCursor | undefined;
}

type CharacterListProjection = Pick<
  CharacterRow,
  | "id"
  | "handle"
  | "name"
  | "starred"
  | "archived"
  | "forbidExternalMedia"
  | "trustHtml"
  | "themeOverride"
  | "backgroundOverride"
  | "avatarAssetId"
  | "createdAt"
  | "tokenSize"
  | "importedFrom"
  | "creator"
>;

const characterListColumns = {
  id: characters.id,
  handle: characters.handle,
  name: characters.name,
  starred: characters.starred,
  archived: characters.archived,
  forbidExternalMedia: characters.forbidExternalMedia,
  trustHtml: characters.trustHtml,
  themeOverride: characters.themeOverride,
  backgroundOverride: characters.backgroundOverride,
  avatarAssetId: characters.avatarAssetId,
  createdAt: characters.createdAt,
  tokenSize: characters.tokenSize,
  importedFrom: characters.importedFrom,
  creator: characters.creator,
};

interface CharacterListRow {
  readonly character: CharacterListProjection;
  readonly avatar: Pick<AssetRow, "hash"> | null;
  readonly elevatorPitch: string | null;
  /** `MAX({@link chatRecencyExpr})` over her visible rooms; null = never chatted (the NULLS-LAST tail). */
  readonly lastChattedAt: number | null;
  /** The total-order resume room attaining the visible maximum, or null for an unchatted character. */
  readonly lastChatId: ChatId | null;
  /** A `COUNT` of those rooms — never null, so a never-chatted character reads 0 (the contract,
   *  stated at the source rather than coalesced in {@link summaryOf}). */
  readonly chatCount: number;
  /** The score the score sorts ORDERED BY — selected through the SAME expression, never re-derived from the
   *  parsed row, so a page's cursor can never disagree with the ordering that produced it. */
  readonly refineryScore: number | null;
}

const assertNever = (value: never): never => {
  throw new Error(`unhandled character list sort: ${String(value)}`);
};

/** The refinery score as a SORTABLE scalar (I2). `characters.refinery` is one JSON blob, so the score sorts
 *  read the `score` member out of it in SQL rather than denormalizing a column: the value has exactly one
 *  writer (the F6 stamp), so a second copy would be a second truth to keep coherent, and the ORDER BY is the
 *  only reader that cannot go through the row parser. `json_extract` yields SQL NULL both when the column is
 *  null and when the blob carries `"score": null` — the two states are the same fact here ("not scored"), so
 *  collapsing them is correct rather than lossy. The sorts pay a table scan, exactly like `tokenSize`. */
const refineryScoreExpr = sql`json_extract(${characters.refinery}, '$.score')`;

// Keep the human membership join separate from the character-seat projection.
const characterSeats = alias(chatParticipants, "character_seats");

type RoomRecency = WithSubqueryWithSelection<
  {
    id: typeof chats.id;
    updatedAt: typeof chats.updatedAt;
    at: SQL.Aliased<number>;
  },
  "character_room_recency"
>;
type RoomSeats = WithSubqueryWithSelection<
  {
    characterId: typeof characterSeats.characterId;
    chatId: RoomRecency["id"];
    updatedAt: RoomRecency["updatedAt"];
    at: RoomRecency["at"];
  },
  "character_room_seats"
>;
type RankedRooms = WithSubqueryWithSelection<
  {
    characterId: RoomSeats["characterId"];
    chatId: RoomSeats["chatId"];
    at: RoomSeats["at"];
    rank: SQL.Aliased<number>;
  },
  "character_ranked_rooms"
>;
type CharacterActivity = WithSubqueryWithSelection<
  {
    characterId: RankedRooms["characterId"];
    lastChattedAt: SQL.Aliased<number | null>;
    lastChatId: SQL.Aliased<ChatId | null>;
    chatCount: SQL.Aliased<number>;
  },
  "character_activity"
>;

/** Aggregate distinct character-room pairs: departed seats count, duplicate seats do not. */
function characterActivityCtes(
  db: Db,
  ownerId: UserId,
): { readonly recency: RoomRecency; readonly seats: RoomSeats; readonly ranked: RankedRooms; readonly activity: CharacterActivity } {
  const recency = db.$with("character_room_recency").as(
    db
      .select({
        id: chats.id,
        updatedAt: chats.updatedAt,
        at: chatRecencyExpr(db).as("recency_at"),
      })
      .from(chats)
      .innerJoin(chatParticipants, memberVisibleChatScope(ownerId, {})),
  );
  const seats = db.$with("character_room_seats").as(
    db
      .selectDistinct({
        characterId: characterSeats.characterId,
        chatId: recency.id,
        updatedAt: recency.updatedAt,
        at: recency.at,
      })
      .from(recency)
      .innerJoin(characterSeats, and(eq(characterSeats.chatId, recency.id), isNotNull(characterSeats.characterId))),
  );
  const ranked = db.$with("character_ranked_rooms").as(
    db
      .select({
        characterId: seats.characterId,
        chatId: seats.chatId,
        at: seats.at,
        rank: sql<number>`row_number() over (partition by ${seats.characterId} order by ${seats.at} desc, ${seats.updatedAt} desc, ${seats.chatId} desc)`.as(
          "room_rank",
        ),
      })
      .from(seats),
  );
  const activity = db.$with("character_activity").as(
    db
      .select({
        characterId: ranked.characterId,
        lastChattedAt: sql<number | null>`max(${ranked.at})`.as("last_chatted_at"),
        lastChatId: sql<ChatId | null>`max(case when ${ranked.rank} = 1 then ${ranked.chatId} end)`.as("last_chat_id"),
        chatCount: count().as("chat_count"),
      })
      .from(ranked)
      .groupBy(ranked.characterId),
  );
  return { recency, seats, ranked, activity };
}

// `recent` sinks never-chatted (a NULL max over no rooms) to the tail via the `is null` leading term, then
// DESC. The two chat-count sorts sink the never-chatted group the same way — the ruling survives, its INPUT
// changed: "never chatted" used to be "no `character_stats` row" and is now "zero visible rooms", so
// the leading term reads `= 0` where it read `is null`. An unchatted card is still never "fewest".
function orderFor(activity: CharacterActivity, sort: CharacterListSort): SQL[] {
  const lastChatted = activity.lastChattedAt;
  const chatCount = sql<number>`coalesce(${activity.chatCount}, 0)`;
  switch (sort) {
    case "recent":
      return [sql`${lastChatted} is null`, desc(lastChatted), desc(characters.createdAt), desc(characters.id)];
    case "alpha":
      return [asc(characters.name), asc(characters.id)];
    case "starred":
      return [desc(characters.starred), asc(characters.name), asc(characters.id)];
    case "newest":
      return [desc(characters.createdAt), desc(characters.id)];
    case "oldest":
      return [asc(characters.createdAt), asc(characters.id)];
    case "mostChats":
      return [desc(chatCount), desc(characters.id)];
    case "fewestChats":
      // never-chatted group still sinks to the tail (never "fewest") — now spelled on the count itself.
      return [sql`${chatCount} = 0`, asc(chatCount), asc(characters.id)];
    case "largestCards":
      return [desc(characters.tokenSize), desc(characters.id)];
    case "smallestCards":
      return [asc(characters.tokenSize), asc(characters.id)];
    case "bestScore":
      return [sql`${refineryScoreExpr} is null`, desc(refineryScoreExpr), desc(characters.id)];
    case "worstScore":
      // Direction-flipped, but the unscored group still sinks LAST — an unscored card is unjudged, never
      // "the worst" (the fewestChats null-group precedent).
      return [sql`${refineryScoreExpr} is null`, asc(refineryScoreExpr), asc(characters.id)];
    default:
      return assertNever(sort);
  }
}

// DESC serves both recent's createdAt tiebreak and newest; ASC is oldest's direction-flipped twin.
function createdAtKeysetDesc(createdAt: number, id: CharacterId): SQL | undefined {
  return or(lt(characters.createdAt, createdAt), and(eq(characters.createdAt, createdAt), lt(characters.id, id)));
}
function createdAtKeysetAsc(createdAt: number, id: CharacterId): SQL | undefined {
  return or(gt(characters.createdAt, createdAt), and(eq(characters.createdAt, createdAt), gt(characters.id, id)));
}

// A null-boundary cursor stays within the null tail; a non-null boundary is followed by the whole null
// tail plus the lower/equal-lastChatted non-null rows.
function recentKeyset(activity: CharacterActivity, cursor: Extract<CharacterListCursor, { sort: "recent" }>): SQL | undefined {
  const lastChatted = activity.lastChattedAt;
  const olderTiebreak = createdAtKeysetDesc(cursor.createdAt, cursor.id);
  if (cursor.lastChattedAt === null) {
    return and(isNull(lastChatted), olderTiebreak);
  }
  return or(isNull(lastChatted), lt(lastChatted, cursor.lastChattedAt), and(eq(lastChatted, cursor.lastChattedAt), olderTiebreak));
}

// NO NULL ARM: the count is a `COUNT`, so every row carries a number and the boundary is a plain
// keyset. DESC needs no zero term — zero is already last.
function mostChatsKeyset(activity: CharacterActivity, cursor: Extract<CharacterListCursor, { sort: "mostChats" }>): SQL | undefined {
  const chatCount = sql<number>`coalesce(${activity.chatCount}, 0)`;
  return or(lt(chatCount, cursor.chatCount), and(eq(chatCount, cursor.chatCount), lt(characters.id, cursor.id)));
}

// Direction-flipped, and the ZERO group still trails every chatted row — so a cursor inside the zero tail
// stays there, and one outside it is followed by the higher counts plus the whole zero tail.
function fewestChatsKeyset(activity: CharacterActivity, cursor: Extract<CharacterListCursor, { sort: "fewestChats" }>): SQL | undefined {
  const chatCount = sql<number>`coalesce(${activity.chatCount}, 0)`;
  const zeroTail = eq(chatCount, 0);
  if (cursor.chatCount === 0) {
    return and(zeroTail, gt(characters.id, cursor.id));
  }
  return or(zeroTail, gt(chatCount, cursor.chatCount), and(eq(chatCount, cursor.chatCount), gt(characters.id, cursor.id)));
}

function tokenSizeKeysetDesc(tokenSize: number, id: CharacterId): SQL | undefined {
  return or(lt(characters.tokenSize, tokenSize), and(eq(characters.tokenSize, tokenSize), lt(characters.id, id)));
}
function tokenSizeKeysetAsc(tokenSize: number, id: CharacterId): SQL | undefined {
  return or(gt(characters.tokenSize, tokenSize), and(eq(characters.tokenSize, tokenSize), gt(characters.id, id)));
}

// The two score keysets — the mostChats/fewestChats null-boundary shape over the JSON-extracted score: a
// null-boundary cursor stays inside the unscored tail; a scored boundary is followed by the lower/equal
// scored rows PLUS the whole unscored tail.
function bestScoreKeyset(cursor: Extract<CharacterListCursor, { sort: "bestScore" }>): SQL | undefined {
  if (cursor.score === null) {
    return and(sql`${refineryScoreExpr} is null`, lt(characters.id, cursor.id));
  }
  return or(
    sql`${refineryScoreExpr} is null`,
    sql`${refineryScoreExpr} < ${cursor.score}`,
    and(sql`${refineryScoreExpr} = ${cursor.score}`, lt(characters.id, cursor.id)),
  );
}

function worstScoreKeyset(cursor: Extract<CharacterListCursor, { sort: "worstScore" }>): SQL | undefined {
  if (cursor.score === null) {
    return and(sql`${refineryScoreExpr} is null`, gt(characters.id, cursor.id));
  }
  return or(
    sql`${refineryScoreExpr} is null`,
    sql`${refineryScoreExpr} > ${cursor.score}`,
    and(sql`${refineryScoreExpr} = ${cursor.score}`, gt(characters.id, cursor.id)),
  );
}

function alphaKeyset(name: string, id: CharacterId): SQL | undefined {
  return or(gt(characters.name, name), and(eq(characters.name, name), gt(characters.id, id)));
}

function keysetFor(activity: CharacterActivity, cursor: CharacterListCursor): SQL | undefined {
  switch (cursor.sort) {
    case "recent":
      return recentKeyset(activity, cursor);
    case "alpha":
      return alphaKeyset(cursor.name, cursor.id);
    case "starred":
      return or(lt(characters.starred, cursor.starred), and(eq(characters.starred, cursor.starred), alphaKeyset(cursor.name, cursor.id)));
    case "newest":
      return createdAtKeysetDesc(cursor.createdAt, cursor.id);
    case "oldest":
      return createdAtKeysetAsc(cursor.createdAt, cursor.id);
    case "mostChats":
      return mostChatsKeyset(activity, cursor);
    case "fewestChats":
      return fewestChatsKeyset(activity, cursor);
    case "largestCards":
      return tokenSizeKeysetDesc(cursor.tokenSize, cursor.id);
    case "smallestCards":
      return tokenSizeKeysetAsc(cursor.tokenSize, cursor.id);
    case "bestScore":
      return bestScoreKeyset(cursor);
    case "worstScore":
      return worstScoreKeyset(cursor);
    default:
      return assertNever(cursor);
  }
}

/** The library SEARCH predicate — the strings the ROW ITSELF renders, over the whole library: the name, the
 *  handle (the subtitle's last fallback), the distilled elevator pitch (the subtitle when it exists), and an
 *  ACCEPTED tag's name. The chat list's `searchPredicate` is the shape this mirrors; the tag arm is what the
 *  client-side `filterCharacters` already matched, kept whole rather than quietly dropped in the move.
 *
 *  PENDING suggestions are NOT searchable: a staged tag is not on the card yet (`canonicalTagsFor` filters
 *  the same way), so matching one would surface a row by a label the user never sees on it.
 *
 *  THE NEEDLE IS A LITERAL, NOT A PATTERN. It used to be interpolated raw, so a search for `%` matched the
 *  ENTIRE library and `_` matched any single character — the user's text was silently compiled into a
 *  wildcard expression. `escapeLikeTerm` (`@orb/db/query`, the one home) + an explicit `ESCAPE '\'` on EVERY
 *  arm makes the term mean itself; the clause is per-arm because SQLite scopes it to one `LIKE`. */
function searchPredicate(db: Db, needle: string): SQL | undefined {
  const like = `%${escapeLikeTerm(needle)}%`;
  // a correlated EXISTS — `characterTags.characterId = characters.id` binds the junction to the OUTER `characters` row, which its one caller `ownedCharacterScope` pins by `eq(characters.ownerId, ownerId)`; the gate judges the subselect alone and cannot see that pin. The tag a junction row names is the card owner's own: `attachTag`/`bulkAttachTag` load the tag and the character owned, and `attachCardTagByName` creates or finds the tag under the `ownerId` its import and suggestion callers pass with that owner's card. Ends if this predicate is used outside an owner-scoped `characters` read.
  return or(
    sql`lower(${characters.name}) like ${like} escape '\\'`,
    sql`lower(${characters.handle}) like ${like} escape '\\'`,
    sql`lower(coalesce(${characterSummaries.elevatorPitch}, '')) like ${like} escape '\\'`,
    exists(
      db
        .select({ labelled: sql`1` })
        .from(characterTags)
        .innerJoin(tags, eq(characterTags.tagId, tags.id))
        .where(and(eq(characterTags.characterId, characters.id), eq(characterTags.status, "accepted"), sql`lower(${tags.name}) like ${like} escape '\\'`)),
    ),
  );
}

/** Does this row carry (or not carry) the chip's tag? One EXISTS per id rather than an `IN` + count: the
 *  include arm is AND-semantics (`filterByChips`' own contract — every include tag must be present), and a
 *  single `IN` would silently degrade it to OR. */
function carriesTag(db: Db, tagId: TagId): SQL {
  return exists(
    db
      .select({ tagged: sql`1` })
      .from(characterTags)
      .where(and(eq(characterTags.characterId, characters.id), eq(characterTags.tagId, tagId), eq(characterTags.status, "accepted"))),
  );
}

/** The ONE place the library list's owner scope + lens predicates are spelled, so the page and its census can
 *  never disagree about what they are a window into / a count of. Synthetic buckets are excluded here, which
 *  is what keeps invariant 3 true of the census as well as of the rows. */
function ownedCharacterScope(db: Db, ownerId: UserId, filter: CharacterListFilter): SQL | undefined {
  return and(
    eq(characters.ownerId, ownerId),
    eq(characters.synthetic, false),
    filter.starred === undefined ? undefined : eq(characters.starred, filter.starred),
    filter.archived === undefined ? undefined : eq(characters.archived, filter.archived),
    filter.search === undefined ? undefined : searchPredicate(db, filter.search),
    ...(filter.includeTagIds ?? []).map((tagId) => carriesTag(db, tagId)),
    ...(filter.excludeTagIds ?? []).map((tagId) => not(carriesTag(db, tagId))),
  );
}

/** Owner's non-synthetic characters, LENS-filtered, sorted + keyset-paged. No offset (skips/dupes under
 *  concurrent writes). */
export async function listOwnedCharactersWithAvatar(db: Db, input: ListOwnedPageInput): Promise<CharacterListRow[]> {
  const { recency, seats, ranked, activity } = characterActivityCtes(db, input.ownerId);
  const scope = ownedCharacterScope(db, input.ownerId, input);
  const keyset = input.cursor === undefined ? undefined : keysetFor(activity, input.cursor);
  const rows = await db
    .with(recency, seats, ranked, activity)
    .select({
      character: characterListColumns,
      avatar: { hash: assets.hash },
      elevatorPitch: characterSummaries.elevatorPitch,
      lastChattedAt: activity.lastChattedAt,
      lastChatId: activity.lastChatId,
      chatCount: sql<number>`coalesce(${activity.chatCount}, 0)`,
      refineryScore: sql<number | null>`${refineryScoreExpr}`,
    })
    .from(characters)
    .leftJoin(activity, eq(activity.characterId, characters.id))
    .leftJoin(assets, eq(characters.avatarAssetId, assets.id))
    .leftJoin(characterSummaries, eq(characterSummaries.characterId, characters.id))
    .where(keyset === undefined ? scope : and(scope, keyset))
    .orderBy(...orderFor(activity, input.sort))
    .limit(input.limit);
  return rows;
}

/** The library list's CENSUS — how many characters match the same scope the page above is a window into. A
 *  real `COUNT`, never `items.length`: a keyset list's loaded-row count is a number that silently means
 *  something else (`countMemberChats`' own note). The `character_summaries` join is the search predicate's,
 *  not a projection — the count selects nothing but the total. */
export async function countOwnedCharacters(db: Db, ownerId: UserId, filter: CharacterListFilter): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(characters)
    .leftJoin(characterSummaries, eq(characterSummaries.characterId, characters.id))
    .where(ownedCharacterScope(db, ownerId, filter));
  return rows.at(0)?.total ?? 0;
}

/** A character carries at least one VISIBLE accepted tag — the predicate the categorized view's
 *  "Uncategorized" bucket is the negation of. Visible, not merely accepted: `isHiddenOnCard` is a display
 *  decision about the CARD, and the grouped view folds by exactly the tags a row paints
 *  (`character-list-view.ts`'s `groupByTag`), so a row whose only tags are hidden IS uncategorized on
 *  screen. One spelling, used by both halves of the census below, so the buckets cannot disagree about
 *  which rows they are about. */
function carriesVisibleTag(db: Db): SQL {
  // a correlated EXISTS — `characterTags.characterId = characters.id` binds the junction to the OUTER `characters` row, which its one caller pins through `ownedCharacterScope` (`eq(characters.ownerId, ownerId)`); the gate judges the subselect alone and cannot see that pin. The tag a junction row names is the card owner's own: `attachTag`/`bulkAttachTag` load the tag and the character owned, and `attachCardTagByName` creates or finds the tag under the `ownerId` its import and suggestion callers pass with that owner's card. Ends if this predicate is used outside an owner-scoped `characters` read.
  return exists(
    db
      .select({ tagged: sql`1` })
      .from(characterTags)
      .innerJoin(tags, eq(tags.id, characterTags.tagId))
      .where(and(eq(characterTags.characterId, characters.id), eq(characterTags.status, "accepted"), eq(tags.isHiddenOnCard, false))),
  );
}

/**
 * THE GROUP-BY-TAG CENSUS, VISIBLE-TAG HALF — per visible tag, how many of the owner's
 * non-synthetic characters carry it WITHIN the given lens.
 *
 * ONE `GROUP BY` over the SAME `ownedCharacterScope` the page and `totalCount` use, which is the whole
 * point: the categorized view's headers used to be an arithmetic over the ~30 rows the keyset happened to
 * have paged in, presented as library facts. A census that is not the page's census is the defect wearing
 * a bigger number.
 *
 * NOT `listOwnedTagFilterVocabulary`, which counts the same junction over the WHOLE library: a lens-blind
 * count printed beside lens-filtered members is a second wrong answer with more authority than the first
 * (the refusal recorded in `character-categorized-list.tsx`, whose two stated disqualifiers — no lens, no
 * uncategorized — are exactly what this pair answers).
 *
 * ACCEPTED + VISIBLE only, matching the client fold: a pending suggestion is not a tag the row wears, and a
 * hidden-on-card tag is not a group the row appears under. Zero-count tags never appear — a `GROUP BY` over
 * the junction cannot produce one, and a header for a bucket with no members is not a fact worth a row.
 *
 * MOST-POPULATED FIRST, ties by name: the order is the SERVER's so the rendered header list has one author
 * (`listOwnedTagFilterVocabulary`'s own rule), and the tie-break makes it a TOTAL order — a count sort alone
 * reshuffles a user-visible list between identical calls.
 */
export async function countOwnedCharactersByVisibleTag(db: Db, ownerId: UserId, filter: CharacterListFilter): Promise<CharacterTagGroupCensus[]> {
  const rows = await db
    .select({ id: tags.id, name: tags.name, folderType: tags.folderType, characters: count() })
    .from(characters)
    .leftJoin(characterSummaries, eq(characterSummaries.characterId, characters.id))
    .innerJoin(characterTags, and(eq(characterTags.characterId, characters.id), eq(characterTags.status, "accepted")))
    .innerJoin(tags, and(eq(tags.id, characterTags.tagId), eq(tags.isHiddenOnCard, false)))
    .where(ownedCharacterScope(db, ownerId, filter))
    .groupBy(tags.id);
  return rows
    .map((row) => ({ id: row.id, name: row.name, folderType: row.folderType, characters: row.characters }))
    .sort((a, b) => b.characters - a.characters || a.name.localeCompare(b.name));
}

/** THE GROUP-BY-TAG CENSUS, UNCATEGORIZED HALF — matching characters carrying NO visible tag.
 *
 *  A SEPARATE COUNT, never a subtraction: a character with two visible tags is counted in BOTH buckets
 *  above, so `totalCount - sum(groups)` is not the uncategorized number and would go negative on a
 *  well-tagged library. This is also the count the prior arm could not source at all. */
export async function countOwnedCharactersWithoutVisibleTag(db: Db, ownerId: UserId, filter: CharacterListFilter): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(characters)
    .leftJoin(characterSummaries, eq(characterSummaries.characterId, characters.id))
    .where(and(ownedCharacterScope(db, ownerId, filter), not(carriesVisibleTag(db))));
  return rows.at(0)?.total ?? 0;
}

/** Ambiguous names are lowercased names shared by multiple owned non-synthetic characters. One
 *  grouped COUNT is bounded to the page names but answers against the whole library; its result is page-
 *  and lens-independent so later pages or filters cannot change a row announced identity. Case-folded names
 *  collide; empty input reads nothing. Persistence returns a list rather than owning in-memory indexes, and
 *  the caller passes its set to summaryOf.
 */
export async function ambiguousNamesFor(db: Db, ownerId: UserId, names: readonly string[]): Promise<readonly string[]> {
  if (names.length === 0) {
    return [];
  }
  const lowerName = sql<string>`lower(${characters.name})`;
  // Not de-duplicated: a page can repeat a name (that IS the collision), and a repeated `IN` term costs
  // nothing next to the de-dup structure the query layer is not allowed to hold.
  const rows = await db
    .select({ name: lowerName, total: count() })
    .from(characters)
    .where(
      and(
        eq(characters.ownerId, ownerId),
        eq(characters.synthetic, false),
        inArray(
          lowerName,
          names.map((name) => name.toLowerCase()),
        ),
      ),
    )
    .groupBy(lowerName)
    .having(sql`count(*) > 1`);
  return rows.map((row) => row.name);
}

/** {@link ambiguousNamesFor} over its own owner-scoped handle: the one name-collision verdict, for a domain that lists characters
 *  outside `character.list` (stats) and must label them as the library row does. Its caller's list is unbounded (stats momentum
 *  passes a name per reply bucket over all history), so repeats collapse and the rest go in batches under the bound-variable cap. */
export function createReadAmbiguousCharacterNames(handle: DatabaseHandle): (ownerId: UserId, names: readonly string[]) => Promise<readonly string[]> {
  const db = databaseForOwner(handle);
  return async (ownerId, names) => {
    const ambiguous: string[] = [];
    // Two variables per name leaves the statement room for its own owner and synthetic binds.
    for (const batch of chunkRows([...new Set(names)], 2)) {
      ambiguous.push(...(await ambiguousNamesFor(db, ownerId, batch)));
    }
    return ambiguous;
  };
}

/** One owned character row (no avatar join) — the `getCard`/remove fast path. Undefined when not owned. */
export async function loadOwnedCharacterRow(db: Db, ownerId: UserId, characterId: CharacterId): Promise<CharacterRow | undefined> {
  const rows = await db
    .select()
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId)))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** MANY owned character rows in one round trip — the batched twin of {@link loadOwnedCharacterRow}, for a
 *  caller holding a SET of ids (the host-handoff card copy). Owner-scoped in the WHERE, so an id that is not
 *  this owner's is simply absent from the result: the caller learns nothing about it, and the absence IS the
 *  refusal (the `getCard` "a null is skip, not an error" contract, widened to a list). A synthetic group row is
 *  absent too: it is room machinery, and a copy would land in the nominee's library as a visible card. An empty
 *  input reads nothing. */
export function listOwnedCharacterRows(db: Db, ownerId: UserId, characterIds: readonly CharacterId[]): Promise<CharacterRow[]> {
  if (characterIds.length === 0) {
    return Promise.resolve([]);
  }
  return db
    .select()
    .from(characters)
    .where(and(eq(characters.ownerId, ownerId), eq(characters.synthetic, false), inArray(characters.id, [...characterIds])));
}

/** No owner scope — the embeddings indexer is a trusted system consumer; not a user-facing surface. */
// D20 un-principal — the embeddings indexer re-reads ids IT enumerated (`listEmbeddableCharacterIdRows`), never a request-supplied id; the owner-facing fast path is `loadOwnedCharacterRow` directly above. Ends the day a door reaches this instead of that.
export async function loadCharacterRowById(db: Db, characterId: CharacterId): Promise<CharacterRow | undefined> {
  const rows = await db.select().from(characters).where(eq(characters.id, characterId)).limit(LIMIT_ONE);
  return rows[0];
}

/** No owner scope — the embeddings bulk pass sweeps the whole corpus; synthetic buckets excluded at source. */
export async function listEmbeddableCharacterIdRows(db: Db, ownerId?: UserId | null): Promise<CharacterId[]> {
  // ownerId scopes the sweep to one owner; omitted/null = every owner (the bulk dev sweep).
  const scope =
    ownerId === undefined || ownerId === null ? eq(characters.synthetic, false) : and(eq(characters.synthetic, false), eq(characters.ownerId, ownerId));
  const rows = await db.select({ id: characters.id }).from(characters).where(scope);
  return rows.map((r) => r.id);
}

/** Find a character by (ownerId, handle) — relies on the per-owner handle unique index. */
export async function findByOwnerHandle(db: Db, ownerId: UserId, handle: CharacterHandle): Promise<CharacterRow | undefined> {
  const rows = await db
    .select()
    .from(characters)
    .where(and(eq(characters.ownerId, ownerId), eq(characters.handle, handle)))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** Every owner character whose display name matches `name`, oldest first. Names are not unique, so the
 *  caller decides what two matches mean. Synthetic group identities are excluded (never user-facing). */
export async function findByOwnerName(db: Db, ownerId: UserId, name: string, caseInsensitive = false): Promise<CharacterId[]> {
  const rows = await db
    .select({ id: characters.id })
    .from(characters)
    .where(
      and(
        eq(characters.ownerId, ownerId),
        caseInsensitive ? sql`${characters.name} COLLATE NOCASE = ${name}` : eq(characters.name, name),
        eq(characters.synthetic, false),
      ),
    )
    .orderBy(asc(characters.createdAt), asc(characters.id));
  return rows.map((row) => row.id);
}

/** The owner's characters named by the avatar asset ids they wear, oldest first so a shared avatar names its
 *  first wearer. One `IN` read over the owner's rows; synthetic group identities are never user-facing. */
export async function namesByOwnerAvatarAssets(
  db: Db,
  ownerId: UserId,
  assetIds: readonly AssetId[],
): Promise<{ readonly assetId: AssetId; readonly name: string }[]> {
  if (assetIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ assetId: characters.avatarAssetId, name: characters.name })
    .from(characters)
    .where(and(eq(characters.ownerId, ownerId), inArray(characters.avatarAssetId, [...assetIds]), eq(characters.synthetic, false)))
    .orderBy(asc(characters.createdAt), asc(characters.id));
  return rows.flatMap((row) => (row.assetId === null ? [] : [{ assetId: row.assetId, name: row.name }]));
}

/** Re-import dedup oracle: the id of the owner's character carrying `importHash` as its import identity or as
 *  the art-less identity it kept when it took its art ({@link attachArtIfMissing}), or undefined. Oldest wins. */
export async function findByOwnerImportHash(db: Db, ownerId: UserId, importHash: string): Promise<CharacterId | undefined> {
  const rows = await db
    .select({ id: characters.id })
    .from(characters)
    .where(and(eq(characters.ownerId, ownerId), or(eq(characters.importHash, importHash), eq(characters.importTextHash, importHash))))
    .orderBy(asc(characters.createdAt), asc(characters.id))
    .limit(LIMIT_ONE);
  return rows[0]?.id;
}

/** Give an art-less owned character its avatar and re-key its import identity in ONE conditional write. The
 *  identity it was found under moves to `importTextHash`, so the JSON card it landed from still finds it. True
 *  when the row took the art; false when it already had one (nothing written). */
export async function attachArtIfMissing(
  db: Db,
  {
    ownerId,
    characterId,
    avatarAssetId,
    importHash,
    at,
  }: { ownerId: UserId; characterId: CharacterId; avatarAssetId: AssetId; importHash: string; at: number },
): Promise<boolean> {
  const rows = await db
    .update(characters)
    // SQLite evaluates every SET expression against the pre-update row, so this copies the OLD import_hash.
    .set({ avatarAssetId, importTextHash: sql`${characters.importHash}`, importHash, updatedAt: at })
    .where(artlessOwnedCharacter(ownerId, characterId))
    .returning({ id: characters.id });
  return rows.length > 0;
}

// The one condition under which an owned character takes imported art, so the dry run's read and the write agree.
function artlessOwnedCharacter(ownerId: UserId, characterId: CharacterId): SQL | undefined {
  return and(eq(characters.id, characterId), eq(characters.ownerId, ownerId), isNull(characters.avatarAssetId));
}

/** Whether {@link attachArtIfMissing} would give the owner's character art now: it exists and has none. */
export async function admitsImportedArt(db: Db, ownerId: UserId, characterId: CharacterId): Promise<boolean> {
  const rows = await db.select({ id: characters.id }).from(characters).where(artlessOwnedCharacter(ownerId, characterId)).limit(1);
  return rows.length > 0;
}

/** A carried asset background pointed at the owner's own asset: the one holding its bytes, else the one its
 *  id names. Null when the owner holds neither, so a restore never paints another account's asset. */
export async function ownedCarriedBackground(db: Db, ownerId: UserId, background: ThemeBackground): Promise<ThemeBackground | null> {
  if (background.kind !== "asset") {
    return null;
  }
  const columns = { id: assets.id, hash: assets.hash, mime: assets.mime };
  const [byBytes] =
    background.assetHash.length === 0
      ? []
      : await db
          .select(columns)
          .from(assets)
          .where(and(eq(assets.ownerId, ownerId), eq(assets.hash, background.assetHash)))
          .limit(LIMIT_ONE);
  const [held] =
    byBytes !== undefined || background.assetId === ""
      ? [byBytes]
      : await db
          .select(columns)
          .from(assets)
          .where(and(eq(assets.ownerId, ownerId), eq(assets.id, background.assetId)))
          .limit(LIMIT_ONE);
  return held === undefined ? null : canonicalBackgroundSource({ ...background, assetId: held.id, assetHash: held.hash, mime: held.mime });
}

/** Write `importHash` onto an owned character that carries no import identity yet. True when written. */
export async function stampImportHashIfUnset(db: Db, { ownerId, characterId, importHash }: StampImportIdentityParams): Promise<boolean> {
  const rows = await db
    .update(characters)
    .set({ importHash })
    .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId), isNull(characters.importHash)))
    .returning({ id: characters.id });
  return rows.length > 0;
}

interface ImportedFromMatch {
  readonly importedFrom: string;
  readonly characterId: CharacterId;
}

/** Batched provenance oracle: the owner's characters whose `importedFrom` is any of `values` (an `IN` read
 *  over the owner's rows; `imported_from` carries no index). Empty `values` short-circuits to no rows (never a bare `IN ()`). Owner-scoped in the WHERE, so
 *  a different owner's same-provenance card is never returned. */
export async function findByOwnerImportedFrom(db: Db, ownerId: UserId, values: readonly string[]): Promise<ImportedFromMatch[]> {
  if (values.length === 0) {
    return [];
  }
  const rows = await db
    .select({ importedFrom: characters.importedFrom, id: characters.id })
    .from(characters)
    .where(and(eq(characters.ownerId, ownerId), inArray(characters.importedFrom, [...values])));
  const out: ImportedFromMatch[] = [];
  for (const row of rows) {
    if (row.importedFrom !== null) {
      out.push({ importedFrom: row.importedFrom, characterId: row.id });
    }
  }
  return out;
}

/** Every handle the owner already uses — the duplicate verb derives a free `<handle>-copy[-n]` from this. */
export async function listOwnerHandles(db: Db, ownerId: UserId): Promise<string[]> {
  const rows = await db.select({ handle: characters.handle }).from(characters).where(eq(characters.ownerId, ownerId));
  return rows.map((r) => r.handle);
}

/** Browse a character's snapshot history, newest first (the opaque blob is read only on restore). */
/** One snapshot row scoped to ITS character (both predicates in the WHERE — a snapshot id under a
 *  different character is undefined, which the verb collapses leak-free). */
export async function loadSnapshotRow(
  db: Db,
  characterId: CharacterId,
  snapshotId: CharacterSnapshotId,
): Promise<typeof characterSnapshots.$inferSelect | undefined> {
  const rows = await db
    .select()
    .from(characterSnapshots)
    .where(and(eq(characterSnapshots.id, snapshotId), eq(characterSnapshots.characterId, characterId)))
    .limit(1);
  return rows[0];
}

export async function listSnapshotSummaries(db: Db, characterId: CharacterId): Promise<SnapshotSummary[]> {
  const rows = await db
    .select({
      id: characterSnapshots.id,
      label: characterSnapshots.label,
      createdAt: characterSnapshots.createdAt,
    })
    .from(characterSnapshots)
    .where(eq(characterSnapshots.characterId, characterId))
    .orderBy(desc(characterSnapshots.createdAt));
  return rows;
}

/** Load one snapshot's stored card blob, scoped to its character. Undefined when absent / wrong character. */
export async function loadSnapshotContent(db: Db, characterId: CharacterId, snapshotId: CharacterSnapshotId): Promise<CharacterCard | undefined> {
  const rows = await db
    .select({ content: characterSnapshots.content })
    .from(characterSnapshots)
    .where(and(eq(characterSnapshots.id, snapshotId), eq(characterSnapshots.characterId, characterId)))
    .limit(LIMIT_ONE);
  const row = rows[0];
  return row === undefined ? undefined : snapshotCardOf(row.content);
}

/** A stored history blob passes the scalar boundary before the card projection applies its structured heals. */
export function snapshotCardOf(content: unknown): CharacterCard {
  return cardOf(storedCardBlobSchema.parse(content));
}

/** Live card for a row or a stored snapshot blob — JSON columns narrowed through the parse-seam. */
export function cardOf(src: StoredCardBlob): CharacterCard {
  return {
    name: src.name,
    description: src.description,
    personality: src.personality,
    scenario: src.scenario,
    greetings: greetingsColumnSchema.parse(src.greetings),
    exampleMessages: src.exampleMessages,
    systemPrompt: src.systemPrompt,
    postHistoryInstructions: src.postHistoryInstructions,
    depthPrompt: depthPromptParser.parse(src.depthPrompt),
    creatorNotes: src.creatorNotes,
    creator: src.creator,
    cardVersion: src.cardVersion,
    nickname: src.nickname,
    source: parseStringArrayColumn(src.source),
    creationDate: src.creationDate,
    modificationDate: src.modificationDate,
    extensions: extensionsParser.parse(src.extensions),
    residualData: residualDataParser.parse(src.residualData),
    avatarAssetId: src.avatarAssetId,
    refinery: refinerySignalsReadParser.parse(src.refinery),
  };
}

// Read-only join over tag's schema via @orb/db, never an import of domain/tag. Pending rows excluded.
export async function canonicalTagsFor(db: Db, characterIds: readonly CharacterId[]): Promise<Map<CharacterId, TagView[]>> {
  // query-local lookup map keyed by characterId. Ends if it outlives the call.
  const map = new Map<CharacterId, TagView[]>();
  if (characterIds.length === 0) {
    return map;
  }
  // `characterIds` are the caller's own characters — every caller passes ids an owner-scoped read just returned (`listOwnedCharactersWithAvatar` in `verbs/list`, `loadOwnedCharacterWithAvatar` before `canonicalTagsOf` in get/create/update/restore/duplicate) — and the tag a junction row names is that card owner's own: `attachTag`/`bulkAttachTag` load the tag and the character owned, and `attachCardTagByName` creates or finds the tag under the `ownerId` its import and suggestion callers pass with that owner's card. Ends if a caller passes ids it did not read owner-scoped.
  const rows = await db
    .select({ characterId: characterTags.characterId, tag: tags })
    .from(characterTags)
    .innerJoin(tags, eq(characterTags.tagId, tags.id))
    .where(and(inArray(characterTags.characterId, characterIds), eq(characterTags.status, "accepted")))
    .orderBy(sql`${tags.sortOrder} is null`, tags.sortOrder, tags.name);
  for (const { characterId, tag } of rows) {
    const view: TagView = {
      id: tag.id,
      name: tag.name,
      color: tag.color,
      color2: tag.color2,
      source: tag.source,
      folderType: tag.folderType,
      sortOrder: tag.sortOrder,
      isHiddenOnCard: tag.isHiddenOnCard,
    };
    const bucket = map.get(characterId);
    if (bucket === undefined) {
      map.set(characterId, [view]);
    } else {
      bucket.push(view);
    }
  }
  return map;
}

/** One character's accepted canonical tags. */
export async function canonicalTagsOf(db: Db, characterId: CharacterId): Promise<readonly TagView[]> {
  return (await canonicalTagsFor(db, [characterId])).get(characterId) ?? [];
}

/** Row + joined avatar + accepted tags → the full owner detail view. */
export function detailOf({ character: row, avatar }: CharacterWithAvatar, canonicalTags: readonly TagView[]): CharacterDetail {
  return {
    ...cardOf(row),
    id: row.id,
    handle: row.handle,
    starred: row.starred,
    archived: row.archived,
    forbidExternalMedia: row.forbidExternalMedia,
    trustHtml: row.trustHtml,
    interactiveHtml: row.interactiveHtml,
    themeOverride: themeOverrideSchema.nullable().parse(row.themeOverride),
    backgroundOverride: themeBackgroundSchema.nullable().parse(row.backgroundOverride),
    importedFrom: row.importedFrom,
    importHash: row.importHash,
    provenance: characterProvenanceOf(row),
    contentHash: row.contentHash,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    avatarHash: avatar?.hash ?? null,
    tags: canonicalTags,
  };
}

/** Project the page row, accepted tags and whole-library ambiguity verdict into list chrome. */
export function summaryOf(
  { character: row, avatar, elevatorPitch, lastChattedAt, lastChatId, chatCount }: CharacterListRow,
  canonicalTags: readonly TagView[],
  ambiguousNames: ReadonlySet<string>,
): CharacterSummary {
  return characterSummarySchema.parse({
    id: row.id,
    handle: row.handle,
    name: row.name,
    starred: row.starred,
    archived: row.archived,
    themeOverride: themeOverrideSchema.nullable().parse(row.themeOverride),
    avatarAssetId: row.avatarAssetId,
    avatarHash: avatar?.hash ?? null,
    createdAt: row.createdAt,
    tokenSize: row.tokenSize,
    tags: canonicalTags,
    elevatorPitch,
    lastChattedAt,
    lastChatId,
    chatCount,
    provenance: characterProvenanceOf(row),
    nameIsAmbiguous: ambiguousNames.has(row.name.toLowerCase()),
  });
}
