// domain/discovery/persistence/embed-store-reads — read-only SELECTs over the embeddings vector store that
// discovery's in-RAM analytics cluster over; discovery writes no vector row here (hub-score write goes
// through the injected `embeddings.writeHubScores` seam). Vector rows carry no ownerId — owner derives via
// characters.ownerId, the present chat host (kind='human' AND role='host' AND leftSeq IS NULL), or assets.ownerId.
// Every vector read keeps only the owner's current generation (`currentGeneration`), so one pass never meets
// two widths or two models.

import type { ImageSkip, ThemeTimelineBucket } from "@orb/contracts/discovery";
import type { ImageCaptionMeta, VectorScope } from "@orb/contracts/embeddings";
import { HOST_ROLES } from "@orb/contracts/identity";
import type { EveryOwnerEstimate, EveryOwnerRun, WorkloadEstimateScope, WorkloadRunScope } from "@orb/contracts/workloads";
import type { Db } from "@orb/db";
import {
  assets,
  characterEmbeddings,
  characters,
  chatDigests,
  chatParticipants,
  chatSegments,
  chats,
  digestThemeAssignments,
  embedGenerations,
  embedGenerationTargets,
  embedSpaceState,
  imageAnalyses,
  imageEmbeddings,
  imageIndexSkips,
  themeClusters,
} from "@orb/db";
import { readableJson } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AssetId, CharacterId, ChatDigestId, ChatId, EmbedGenerationId, ThemeClusterId, UserId } from "@orb/kit/ids";
import { UnreadableJsonText } from "@orb/kit/json";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, max, min, notInArray, sql } from "drizzle-orm";
import { calendarBucketStartSql } from "#primitives/calendar-bucket-sql";
import type { HubVector } from "../contract/results.ts";
import { ownedRealCharacters, realCharactersOfEveryOwner } from "./character-scope.ts";

/**
 * The owner's current generation for one scope: the active one search reads, or the target while no promotion
 * has landed, so a pass during a rebuild sees the partial new index. A switch deletes the old generation's rows and
 * the store refuses a late write for it; this key keeps any other-generation row out of every pass regardless.
 */
function currentGeneration(rowGeneration: SQLWrapper, owner: SQLWrapper, scope: VectorScope): SQL {
  const task = scope === "images" ? "imageEmbed" : "embed";
  return sql`${rowGeneration} = coalesce(
    (select ${embedSpaceState.activeGenerationId} from ${embedSpaceState} where ${embedSpaceState.ownerId} = ${owner} and ${embedSpaceState.scope} = ${scope}),
    (select ${embedGenerationTargets.generationId} from ${embedGenerationTargets} where ${embedGenerationTargets.ownerId} = ${owner} and ${embedGenerationTargets.task} = ${task})
  )`;
}

const currentCard = currentGeneration(characterEmbeddings.generationId, characters.ownerId, "cards");
const currentDigest = currentGeneration(chatDigests.generationId, chatParticipants.userId, "memory");
const currentSegment = currentGeneration(chatSegments.generationId, chatParticipants.userId, "memory");
const currentImage = currentGeneration(imageEmbeddings.generationId, assets.ownerId, "images");

type DigestKeywordRow = Readonly<Pick<typeof chatDigests.$inferSelect, "scopedCharacterId" | "isGroup" | "contentHash" | "keywords">> & {
  readonly ownerId: NonNullable<(typeof chatParticipants.$inferSelect)["userId"]>;
};

interface OwnedCharacterVector {
  readonly generationId: EmbedGenerationId;
  readonly fingerprint: string | null;
  readonly characterId: CharacterId;
  readonly ownerId: UserId;
  readonly model: string;
  readonly embedding: Float32Array;
  readonly contentHash: string;
}

interface DigestHubVector extends HubVector {
  readonly tier: number;
}

interface OwnedDigestVector {
  readonly digestId: ChatDigestId;
  readonly ownerId: UserId;
  readonly isGroup: boolean;
  readonly tier: number;
  readonly model: string;
  readonly embedding: Float32Array;
  readonly contentHash: string;
  readonly keywords: string[];
}

/** One owner's card content HASHES — the duplicate pass's input minus the vectors. */
interface OwnedCharacterHash {
  readonly characterId: CharacterId;
  readonly contentHash: string;
}

/**
 * One owner's card content hashes, no embeddings. The `identicalCharacterPairs` readout needs only the hash
 * column, and pulling 327 float32 vectors to count collisions would be an analytics pass wearing a view's
 * clothes — this is the same scope as {@link readOwnedCharacterVectors} (synthetic excluded, owner via
 * `characters.ownerId`) so the count answers for exactly the population the duplicate pass scans.
 */
export async function readOwnedCharacterHashes(db: Db, ownerId: UserId): Promise<OwnedCharacterHash[]> {
  return await db
    .select({ characterId: characterEmbeddings.characterId, contentHash: characterEmbeddings.contentHash })
    .from(characterEmbeddings)
    .innerJoin(characters, eq(characterEmbeddings.characterId, characters.id))
    .where(and(ownedRealCharacters(ownerId), currentCard));
}

// ── duplicate-character pass ──────────────────────────────────────────────────
/** The owner's current card vectors and generation provenance, excluding synthetic characters. */
export async function readOwnedCharacterVectors(db: Db, ownerId: UserId): Promise<OwnedCharacterVector[]> {
  const scope = ownedRealCharacters(ownerId);
  return await db
    .select({
      generationId: characterEmbeddings.generationId,
      fingerprint: embedGenerations.fingerprint,
      characterId: characterEmbeddings.characterId,
      ownerId: characters.ownerId,
      model: characterEmbeddings.model,
      embedding: characterEmbeddings.embedding,
      contentHash: characterEmbeddings.contentHash,
    })
    .from(characterEmbeddings)
    .leftJoin(embedGenerations, and(eq(embedGenerations.id, characterEmbeddings.generationId), eq(embedGenerations.ownerId, ownerId)))
    .innerJoin(characters, eq(characterEmbeddings.characterId, characters.id))
    .where(and(scope, currentCard));
}

async function readEveryOwnerCharacterVectors(db: Db, _run: EveryOwnerRun): Promise<OwnedCharacterVector[]> {
  const scope = realCharactersOfEveryOwner();
  return await db
    .select({
      generationId: characterEmbeddings.generationId,
      fingerprint: embedGenerations.fingerprint,
      characterId: characterEmbeddings.characterId,
      ownerId: characters.ownerId,
      model: characterEmbeddings.model,
      embedding: characterEmbeddings.embedding,
      contentHash: characterEmbeddings.contentHash,
    })
    .from(characterEmbeddings)
    .leftJoin(embedGenerations, eq(embedGenerations.id, characterEmbeddings.generationId))
    .innerJoin(characters, eq(characterEmbeddings.characterId, characters.id))
    .where(and(scope, currentCard));
}

/** Execute the caller's typed enumeration scope; null requires its actual run. */
export function readRunCharacterVectors(db: Db, scope: WorkloadRunScope): Promise<OwnedCharacterVector[]> {
  return scope.ownerId === null ? readEveryOwnerCharacterVectors(db, scope.everyOwnerRun) : readOwnedCharacterVectors(db, scope.ownerId);
}

// ── hub passes (always owner-scoped — csls analyzes YOUR OWN library only, no cross-tenant read) ──

/** ONE owner's card embeddings as hub rows (owner via `characters.ownerId`) — the owner-local hub space.
 *  Synthetic-excluded like every sibling analytics read: the hub space is what the owner's CARDS look like,
 *  and a per-room group bucket in it shifts the mean every real card's CSLS score is measured against. */
export async function readCharacterHubVectors(db: Db, ownerId: UserId): Promise<HubVector[]> {
  return await db
    .select({
      id: characterEmbeddings.id,
      model: characterEmbeddings.model,
      embedding: characterEmbeddings.embedding,
      contentHash: characterEmbeddings.contentHash,
    })
    .from(characterEmbeddings)
    .innerJoin(characters, eq(characterEmbeddings.characterId, characters.id))
    .where(and(ownedRealCharacters(ownerId), currentCard));
}

/** ONE owner's digest embeddings as hub rows, carrying `tier` (owner = the present chat host). */
export async function readDigestHubVectors(db: Db, ownerId: UserId): Promise<DigestHubVector[]> {
  return await db
    .select({
      id: chatDigests.id,
      model: chatDigests.model,
      tier: chatDigests.tier,
      embedding: chatDigests.embedding,
      contentHash: chatDigests.contentHash,
    })
    .from(chatDigests)
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatDigests.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        eq(chatParticipants.userId, ownerId),
        isNull(chatParticipants.leftSeq),
      ),
    )
    .where(currentDigest);
}

/** ONE owner's verbatim segment embeddings as hub rows (owner = the present chat host, via `chatId`). */
export async function readSegmentHubVectors(db: Db, ownerId: UserId): Promise<HubVector[]> {
  return await db
    .select({
      id: chatSegments.id,
      model: chatSegments.model,
      embedding: chatSegments.embedding,
      contentHash: chatSegments.contentHash,
    })
    .from(chatSegments)
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatSegments.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        eq(chatParticipants.userId, ownerId),
        isNull(chatParticipants.leftSeq),
      ),
    )
    .where(currentSegment);
}

/** ONE owner's image embeddings as hub rows (owner via `assets.ownerId`); image↔image hub ONLY. */
export async function readImageHubVectors(db: Db, ownerId: UserId): Promise<HubVector[]> {
  return await db
    .select({
      id: imageEmbeddings.id,
      model: imageEmbeddings.model,
      embedding: imageEmbeddings.embedding,
      contentHash: imageEmbeddings.contentHash,
    })
    .from(imageEmbeddings)
    .innerJoin(assets, eq(imageEmbeddings.assetId, assets.id))
    .where(and(eq(assets.ownerId, ownerId), currentImage));
}

// ── distinct-owner enumerations (the BULK csls fan-out universe — the owners who HAVE rows in each table) ──
/** Distinct owners with card embeddings (via `characters.ownerId`). */
export async function distinctCharacterHubOwners(db: Db, _run: EveryOwnerRun): Promise<UserId[]> {
  const rows = await db
    .selectDistinct({ ownerId: characters.ownerId })
    .from(characterEmbeddings)
    .innerJoin(characters, eq(characterEmbeddings.characterId, characters.id))
    // Same belt as the per-owner read this enumeration fans out to: an owner whose only embedded characters
    // are synthetic has NOTHING for the card-hub pass to score, and listing them mints an empty pass.
    .where(realCharactersOfEveryOwner());
  return rows.map((r) => r.ownerId);
}

/** Distinct present-host owners with digest embeddings. */
export async function distinctDigestHubOwners(db: Db, _run: EveryOwnerRun): Promise<UserId[]> {
  const rows = await db
    .selectDistinct({ ownerId: chatParticipants.userId })
    .from(chatDigests)
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatDigests.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        isNull(chatParticipants.leftSeq),
      ),
    );
  return rows.flatMap((r) => (r.ownerId === null ? [] : [r.ownerId]));
}

/** Distinct present-host owners with segment embeddings. */
export async function distinctSegmentHubOwners(db: Db, _run: EveryOwnerRun): Promise<UserId[]> {
  const rows = await db
    .selectDistinct({ ownerId: chatParticipants.userId })
    .from(chatSegments)
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatSegments.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        isNull(chatParticipants.leftSeq),
      ),
    );
  return rows.flatMap((r) => (r.ownerId === null ? [] : [r.ownerId]));
}

/** Distinct owners with image embeddings (via `assets.ownerId`). */
export async function distinctImageHubOwners(db: Db, _run: EveryOwnerRun): Promise<UserId[]> {
  const rows = await db.selectDistinct({ ownerId: assets.ownerId }).from(imageEmbeddings).innerJoin(assets, eq(imageEmbeddings.assetId, assets.id));
  return rows.map((r) => r.ownerId);
}

/**
 * THE BULK-PASS ANNOUNCE AUDIENCE (event-bus coverage survey §2.5/§3.4-4) — every owner who has ANYTHING in
 * the corpus, as the union of the four per-kind enumerations above. A background recompute run with
 * `ownerId: null` rewrites derived rows across owners, and a user-bus event reaches exactly one user's
 * channel, so the terminal fan needs a list; this is that list, homed beside the four sets it unions.
 *
 * DELIBERATELY OVER-INCLUSIVE, and the trade is the right way round. An owner whose rows this particular
 * pass did not actually change gets one `corpusRecomputed` and pays one refetch of already-correct data;
 * getting the set EXACT would mean threading a touched-owner accumulator through six independent pass
 * internals (themes · distillation · co-occurrence · duplicates · hub scores · the embeddings index sweep).
 * The user-bus contract licenses exactly this: the payload is a targeting HINT, delivery is live-only and
 * droppable, and subscribers are level-triggered (re-read by id, never apply the event as a delta). The
 * failure that matters is the other direction — an owner NOT told is frozen at `staleTime: Infinity` until
 * gcTime evicts, which is the defect this member exists to close.
 */
export async function distinctCorpusOwners(handle: DatabaseHandle, run: EveryOwnerRun): Promise<UserId[]> {
  const db = databaseForOwner(handle);
  const perKind = await Promise.all([
    distinctCharacterHubOwners(db, run),
    distinctDigestHubOwners(db, run),
    distinctSegmentHubOwners(db, run),
    distinctImageHubOwners(db, run),
  ]);
  // `indexOf` rather than a Set: `persistence/` holds no in-memory state, and the union is over the box's
  // USER count, so the quadratic is a handful of comparisons.
  return perKind.flat().filter((ownerId, index, all) => all.indexOf(ownerId) === index);
}

// ── theme pass ────────────────────────────────────────────────────────────────
/** Every digest embedding tagged with its owner (present chat host) + isGroup + tier + space — the theme
 *  clustering inputs. Present-host join only — a departed ex-host must not re-attribute the digest. */
const digestVectorFields = {
  digestId: chatDigests.id,
  ownerId: chatParticipants.userId,
  isGroup: chatDigests.isGroup,
  tier: chatDigests.tier,
  model: chatDigests.model,
  embedding: chatDigests.embedding,
  contentHash: chatDigests.contentHash,
  keywords: chatDigests.keywords,
};

export async function readOwnedDigestVectors(db: Db, ownerId: UserId): Promise<OwnedDigestVector[]> {
  const hostJoin = and(
    eq(chatParticipants.chatId, chatDigests.chatId),
    eq(chatParticipants.kind, "human"),
    inArray(chatParticipants.role, HOST_ROLES),
    eq(chatParticipants.userId, ownerId),
    isNull(chatParticipants.leftSeq),
  );
  return await db
    .select(digestVectorFields)
    .from(chatDigests)
    .innerJoin(chatParticipants, hostJoin)
    .where(currentDigest)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

async function readEveryOwnerDigestVectors(db: Db, _run: EveryOwnerRun): Promise<OwnedDigestVector[]> {
  const hostJoin = and(
    eq(chatParticipants.chatId, chatDigests.chatId),
    eq(chatParticipants.kind, "human"),
    inArray(chatParticipants.role, HOST_ROLES),
    isNull(chatParticipants.leftSeq),
  );
  return await db
    .select(digestVectorFields)
    .from(chatDigests)
    .innerJoin(chatParticipants, hostJoin)
    .where(currentDigest)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

async function readEveryOwnerEstimateDigestVectors(db: Db, _estimate: EveryOwnerEstimate): Promise<OwnedDigestVector[]> {
  const hostJoin = and(
    eq(chatParticipants.chatId, chatDigests.chatId),
    eq(chatParticipants.kind, "human"),
    inArray(chatParticipants.role, HOST_ROLES),
    isNull(chatParticipants.leftSeq),
  );
  return await db
    .select(digestVectorFields)
    .from(chatDigests)
    .innerJoin(chatParticipants, hostJoin)
    .where(currentDigest)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

/** Exact estimate inputs have count-only authority, separate from the run scope. */
export function readEstimateDigestVectors(db: Db, scope: WorkloadEstimateScope): Promise<OwnedDigestVector[]> {
  return scope.ownerId === null ? readEveryOwnerEstimateDigestVectors(db, scope.everyOwnerEstimate) : readOwnedDigestVectors(db, scope.ownerId);
}

/** Read only the explicitly selected execution scope. */
export function readRunDigestVectors(db: Db, scope: WorkloadRunScope): Promise<OwnedDigestVector[]> {
  return scope.ownerId === null ? readEveryOwnerDigestVectors(db, scope.everyOwnerRun) : readOwnedDigestVectors(db, scope.ownerId);
}

// ── cooccurrence pass ───────────────────────────────────────────────────────
/** Every tier-0 digest's keyword material tagged with its owner (present chat host) + witnessing character
 *  + isGroup + contentHash — the cooccurrence + per-character keyword-profile inputs. Tier-0 leaves only.
 *  `isGroup` rides the row rather than the predicate (the sibling {@link readOwnedDigestVectors} shape) so the
 *  pass can report the read plane and its solo sub-plane as separate counts. */
const digestKeywordFields = {
  ownerId: chatParticipants.userId,
  scopedCharacterId: chatDigests.scopedCharacterId,
  isGroup: chatDigests.isGroup,
  contentHash: chatDigests.contentHash,
  keywords: chatDigests.keywords,
};

async function readOwnedDigestKeywords(db: Db, ownerId: UserId): Promise<DigestKeywordRow[]> {
  const hostJoin = and(
    eq(chatParticipants.chatId, chatDigests.chatId),
    eq(chatParticipants.kind, "human"),
    inArray(chatParticipants.role, HOST_ROLES),
    eq(chatParticipants.userId, ownerId),
    isNull(chatParticipants.leftSeq),
  );
  return await db
    .select(digestKeywordFields)
    .from(chatDigests)
    .innerJoin(chatParticipants, hostJoin)
    .where(and(eq(chatDigests.tier, 0), currentDigest))
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

async function readEveryOwnerDigestKeywords(db: Db, _run: EveryOwnerRun): Promise<DigestKeywordRow[]> {
  const hostJoin = and(
    eq(chatParticipants.chatId, chatDigests.chatId),
    eq(chatParticipants.kind, "human"),
    inArray(chatParticipants.role, HOST_ROLES),
    isNull(chatParticipants.leftSeq),
  );
  return await db
    .select(digestKeywordFields)
    .from(chatDigests)
    .innerJoin(chatParticipants, hostJoin)
    .where(and(eq(chatDigests.tier, 0), currentDigest))
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

/** Read only the explicitly selected execution scope. */
export function readRunDigestKeywords(db: Db, scope: WorkloadRunScope): Promise<DigestKeywordRow[]> {
  return scope.ownerId === null ? readEveryOwnerDigestKeywords(db, scope.everyOwnerRun) : readOwnedDigestKeywords(db, scope.ownerId);
}

// ── chat near-dup arm (Jaccard of segment content-hashes + fork lineage) ─────
// A present-host predicate factory for the owner-scope join (a departed ex-host must not re-attribute).
function segmentHostJoin(chatIdCol: typeof chatSegments.chatId, ownerId: UserId): ReturnType<typeof and> {
  const common = [eq(chatParticipants.kind, "human"), inArray(chatParticipants.role, HOST_ROLES), isNull(chatParticipants.leftSeq)];
  return and(eq(chatParticipants.chatId, chatIdCol), eq(chatParticipants.userId, ownerId), ...common);
}

interface ChatSegmentHash {
  readonly ownerId: UserId;
  readonly chatId: ChatId;
  readonly contentHash: string;
}

/** Every verbatim segment content-hash of the owner's hosted chats — the Jaccard set elements for the chat
 *  near-dup arm. */
async function readOwnedChatSegmentHashes(db: Db, ownerId: UserId): Promise<ChatSegmentHash[]> {
  return await db
    .select({
      ownerId: chatParticipants.userId,
      chatId: chatSegments.chatId,
      contentHash: chatSegments.contentHash,
    })
    .from(chatSegments)
    .innerJoin(chatParticipants, segmentHostJoin(chatSegments.chatId, ownerId))
    .where(currentSegment)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

async function readEveryOwnerChatSegmentHashes(db: Db, _run: EveryOwnerRun): Promise<ChatSegmentHash[]> {
  return await db
    .select({
      ownerId: chatParticipants.userId,
      chatId: chatSegments.chatId,
      contentHash: chatSegments.contentHash,
    })
    .from(chatSegments)
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatSegments.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        isNull(chatParticipants.leftSeq),
      ),
    )
    .where(currentSegment)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

/** Read only the explicitly selected execution scope. */
export function readRunChatSegmentHashes(db: Db, scope: WorkloadRunScope): Promise<ChatSegmentHash[]> {
  return scope.ownerId === null ? readEveryOwnerChatSegmentHashes(db, scope.everyOwnerRun) : readOwnedChatSegmentHashes(db, scope.ownerId);
}

interface ChatLineageEdge {
  readonly ownerId: UserId;
  readonly chatId: ChatId;
  readonly parentChatId: ChatId | null;
}

/** Every hosted chat of the owner with its fork parent — the lineage the near-dup arm walks to label a
 *  pair `forked` vs `duplicate`. */
async function readOwnedChatLineage(db: Db, ownerId: UserId): Promise<ChatLineageEdge[]> {
  const common = [eq(chatParticipants.kind, "human"), inArray(chatParticipants.role, HOST_ROLES), isNull(chatParticipants.leftSeq)];
  const hostJoin = and(eq(chatParticipants.chatId, chats.id), eq(chatParticipants.userId, ownerId), ...common);
  return await db
    .select({
      ownerId: chatParticipants.userId,
      chatId: chats.id,
      parentChatId: chats.parentChatId,
    })
    .from(chats)
    .innerJoin(chatParticipants, hostJoin)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

async function readEveryOwnerChatLineage(db: Db, _run: EveryOwnerRun): Promise<ChatLineageEdge[]> {
  const common = [eq(chatParticipants.kind, "human"), inArray(chatParticipants.role, HOST_ROLES), isNull(chatParticipants.leftSeq)];
  const hostJoin = and(eq(chatParticipants.chatId, chats.id), ...common);
  return await db
    .select({
      ownerId: chatParticipants.userId,
      chatId: chats.id,
      parentChatId: chats.parentChatId,
    })
    .from(chats)
    .innerJoin(chatParticipants, hostJoin)
    .then((rows) => rows.flatMap((r) => (r.ownerId === null ? [] : [{ ...r, ownerId: r.ownerId }])));
}

/** Read only the explicitly selected execution scope. */
export function readRunChatLineage(db: Db, scope: WorkloadRunScope): Promise<ChatLineageEdge[]> {
  return scope.ownerId === null ? readEveryOwnerChatLineage(db, scope.everyOwnerRun) : readOwnedChatLineage(db, scope.ownerId);
}

interface Tier0DigestSpan {
  readonly digestId: ChatDigestId;
  readonly chatId: ChatId;
  readonly seqStart: number;
  readonly seqEnd: number;
}

/** Every tier-0 digest with a theme assignment, mapped to its verbatim seq-span — the msgMidAt backfill input.
 *
 *  AGGREGATED PER DIGEST, for the same reason {@link readSegmentBlockSpans} aggregates per block:
 *  `chat_segments` holds N chunk rows for an over-window block, so a distinct row-per-chunk read handed the
 *  backfill several partial spans for ONE digest. `backfillMsgMidAt` UPDATEs by `digestId`, so the last row in
 *  an unordered result won — a chunked scene's story-time stamp was whichever chunk the planner emitted last,
 *  never the whole block's `[min(seqStart), max(seqEnd)]`. */
async function readOwnedTier0DigestSpans(db: Db, ownerId: UserId): Promise<Tier0DigestSpan[]> {
  const base = db
    .select({
      digestId: chatDigests.id,
      chatId: chatDigests.chatId,
      seqStart: min(chatSegments.seqStart),
      seqEnd: max(chatSegments.seqEnd),
    })
    .from(digestThemeAssignments)
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId))
    .innerJoin(chatSegments, and(eq(chatSegments.chatId, chatDigests.chatId), eq(chatSegments.blockIdx, chatDigests.blockIdx)));
  const scoped = base.innerJoin(
    chatParticipants,
    and(
      eq(chatParticipants.chatId, chatDigests.chatId),
      eq(chatParticipants.kind, "human"),
      inArray(chatParticipants.role, HOST_ROLES),
      eq(chatParticipants.userId, ownerId),
      isNull(chatParticipants.leftSeq),
    ),
  );
  const rows = await scoped.where(eq(chatDigests.tier, 0)).groupBy(chatDigests.id, chatDigests.chatId);
  return rows.flatMap((r) => (r.seqStart === null || r.seqEnd === null ? [] : [{ ...r, seqStart: r.seqStart, seqEnd: r.seqEnd }]));
}

async function readEveryOwnerTier0DigestSpans(db: Db, _run: EveryOwnerRun): Promise<Tier0DigestSpan[]> {
  const base = db
    .select({
      digestId: chatDigests.id,
      chatId: chatDigests.chatId,
      seqStart: min(chatSegments.seqStart),
      seqEnd: max(chatSegments.seqEnd),
    })
    .from(digestThemeAssignments)
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId))
    .innerJoin(chatSegments, and(eq(chatSegments.chatId, chatDigests.chatId), eq(chatSegments.blockIdx, chatDigests.blockIdx)));
  const scoped = base;
  const rows = await scoped.where(eq(chatDigests.tier, 0)).groupBy(chatDigests.id, chatDigests.chatId);
  return rows.flatMap((r) => (r.seqStart === null || r.seqEnd === null ? [] : [{ ...r, seqStart: r.seqStart, seqEnd: r.seqEnd }]));
}

/** Read only the explicitly selected execution scope. */
export function readTier0DigestSpans(db: Db, scope: WorkloadRunScope): Promise<Tier0DigestSpan[]> {
  return scope.ownerId === null ? readEveryOwnerTier0DigestSpans(db, scope.everyOwnerRun) : readOwnedTier0DigestSpans(db, scope.ownerId);
}

interface TierKDigestRow {
  readonly digestId: ChatDigestId;
  readonly chatId: ChatId;
  readonly tier: number;
  readonly blockIdx: number;
}

/** Every tier-k (tier \> 0) digest with a theme assignment — no 1:1 segment sibling, so the seq-span is
 *  derived from the injected memory tier-grid (`Tier0RangeOp`) over {@link readSegmentBlockSpans}. */
async function readOwnedTierKDigestSpans(db: Db, ownerId: UserId): Promise<TierKDigestRow[]> {
  const base = db
    .selectDistinct({
      digestId: chatDigests.id,
      chatId: chatDigests.chatId,
      tier: chatDigests.tier,
      blockIdx: chatDigests.blockIdx,
    })
    .from(digestThemeAssignments)
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId));
  return await base
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatDigests.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        eq(chatParticipants.userId, ownerId),
        isNull(chatParticipants.leftSeq),
      ),
    )
    .where(gt(chatDigests.tier, 0));
}

async function readEveryOwnerTierKDigestSpans(db: Db, _run: EveryOwnerRun): Promise<TierKDigestRow[]> {
  const base = db
    .selectDistinct({
      digestId: chatDigests.id,
      chatId: chatDigests.chatId,
      tier: chatDigests.tier,
      blockIdx: chatDigests.blockIdx,
    })
    .from(digestThemeAssignments)
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId));
  return await base.where(gt(chatDigests.tier, 0));
}

/** Read only the explicitly selected execution scope. */
export function readTierKDigestSpans(db: Db, scope: WorkloadRunScope): Promise<TierKDigestRow[]> {
  return scope.ownerId === null ? readEveryOwnerTierKDigestSpans(db, scope.everyOwnerRun) : readOwnedTierKDigestSpans(db, scope.ownerId);
}

type SegmentBlockSpan = Readonly<Pick<typeof chatSegments.$inferSelect, "chatId" | "blockIdx" | "seqStart" | "seqEnd">>;

/** The verbatim block grid of the given chats — each tier-0 block's seq-span. The tier-k backfill folds a
 *  digest's covered blockIdx range over these to derive its whole-span `[min(seqStart), max(seqEnd)]`.
 *
 *  AGGREGATED PER BLOCK: `chat_segments` holds N chunk rows per block (an over-window block is chunked
 *  rather than truncated), so the grid folds `min(seq_start)`/`max(seq_end)` per `(chat, block)`. A distinct
 *  row-per-chunk read would put several spans in one grid slot and the last one written would win — silently
 *  shrinking a chunked block's contribution to every tier-k digest that covers it. */
export async function readSegmentBlockSpans(db: Db, chatIds: readonly ChatId[]): Promise<SegmentBlockSpan[]> {
  if (chatIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      chatId: chatSegments.chatId,
      blockIdx: chatSegments.blockIdx,
      seqStart: min(chatSegments.seqStart),
      seqEnd: max(chatSegments.seqEnd),
    })
    .from(chatSegments)
    .where(inArray(chatSegments.chatId, [...chatIds]))
    .groupBy(chatSegments.chatId, chatSegments.blockIdx);
  return rows.flatMap((r) => (r.seqStart === null || r.seqEnd === null ? [] : [{ ...r, seqStart: r.seqStart, seqEnd: r.seqEnd }]));
}

// ── composed views (home coverage + theme-detail members/timeline) ───────────
/** Corpus coverage — how much of the owner's library is indexed (catalog size). */
export async function readCorpusCoverage(db: Db, ownerId: UserId): Promise<{ characters: number }> {
  const chars = await db.select({ n: sql<number>`count(*)` }).from(characters).where(ownedRealCharacters(ownerId));
  return { characters: chars[0]?.n ?? 0 };
}

/** THE THEME-CLUSTER OWNER PREDICATE, shared by the two `themeDetail` reads. `theme_clusters`
 *  carries its own `ownerId` (D23 — the row's own key dimension), so the belt is a join on the cluster
 *  itself rather than a walk out to a chat host. Both reads take a caller-supplied `themeClusterId`:
 *  `verbs/views::themeDetail` resolves it from an owner-scoped list one hop earlier, which is derivation,
 *  not enforcement — the seven-seam pass (24092223f7) ruled that class toward a predicate AT the seam.
 *
 *  NOT ALSO A `characters.ownerId` PREDICATE, deliberately: a digest's `scopedCharacterId` in a shared room
 *  can legitimately be a co-member's card, so belting the card axis here would silently delete real rows
 *  from the owner's own theme detail. The cluster is the ownership authority; the digests under it are
 *  already the owner's own by the assignment pass's construction. */
function ownedThemeCluster(ownerId: UserId, themeClusterId: ThemeClusterId): SQL | undefined {
  return and(eq(themeClusters.id, digestThemeAssignments.themeClusterId), eq(themeClusters.id, themeClusterId), eq(themeClusters.ownerId, ownerId));
}

/** The characters most present in a theme cluster — each witnessing character's digest count, descending. */
export async function readThemeClusterMembers(
  db: Db,
  ownerId: UserId,
  themeClusterId: ThemeClusterId,
  limit: number,
): Promise<{ characterId: CharacterId; name: string; count: number }[]> {
  return await db
    .select({
      characterId: chatDigests.scopedCharacterId,
      name: characters.name,
      count: sql<number>`count(*)`,
    })
    .from(digestThemeAssignments)
    .innerJoin(themeClusters, ownedThemeCluster(ownerId, themeClusterId))
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId))
    .innerJoin(characters, eq(characters.id, chatDigests.scopedCharacterId))
    .where(and(eq(digestThemeAssignments.themeClusterId, themeClusterId), realCharactersOfEveryOwner()))
    .groupBy(chatDigests.scopedCharacterId, characters.name)
    // Total order: equal-count members were left in scan order, so the LIMIT cut a different set between two
    // identical reads of one theme.
    .orderBy(desc(sql`count(*)`), asc(characters.name))
    .limit(limit);
}

/** An assignment's story-time UTC calendar bucket: the floor `calendarBucketStart` applies, in SQL. Story time
 *  ships as buckets, never as a SQL-formatted month, so the client folds them into the viewer's months. */
export function storyTimeBucketStart(): SQL<number> {
  return calendarBucketStartSql(digestThemeAssignments.msgMidAt);
}

/** A theme cluster's story-time timeline — assigned-digest count per UTC calendar bucket, ascending. */
export async function readThemeClusterTimeline(db: Db, ownerId: UserId, themeClusterId: ThemeClusterId): Promise<ThemeTimelineBucket[]> {
  const bucket = storyTimeBucketStart();
  return await db
    .select({ bucketStart: bucket, count: sql<number>`count(*)` })
    .from(digestThemeAssignments)
    .innerJoin(themeClusters, ownedThemeCluster(ownerId, themeClusterId))
    .where(and(eq(digestThemeAssignments.themeClusterId, themeClusterId), isNotNull(digestThemeAssignments.msgMidAt)))
    .groupBy(bucket)
    .orderBy(asc(bucket));
}

// ── image analytics (the AVATAR-lens reads; SHARED_AVATAR_MIN_REFS exclusion) ─
// A shared/default avatar (one asset that is the current avatar of ≥ this many REAL characters, via CAS dedup; a synthetic group row never counts)
// represents no one character and is excluded from cross-modal alignment + facet distributions.
const SHARED_AVATAR_MIN_REFS = 3;

const IMAGE_VECTOR_LENS = "image-raw";
const IMAGE_CAPTION_LENS = "image-captioned";

async function sharedAvatarAssetIds(db: Db, ownerId: UserId): Promise<AssetId[]> {
  const rows = await db
    .select({ id: characters.avatarAssetId })
    .from(characters)
    .where(and(ownedRealCharacters(ownerId), isNotNull(characters.avatarAssetId)))
    .groupBy(characters.avatarAssetId)
    .having(gte(sql<number>`count(*)`, SHARED_AVATAR_MIN_REFS));
  return rows.flatMap((r) => (r.id === null ? [] : [r.id]));
}

// notInArray([]) is invalid, so only apply the exclusion when there IS a shared avatar.
// the column is nullable, but all three consumers below reach `characters` through `innerJoin(characters, eq(characters.avatarAssetId, imageEmbeddings.assetId))` — a NULL avatar can never satisfy that join, so no row this predicate could drop is in the set to begin with. Ends the day a consumer LEFT-joins the avatar (then the NULLs are live and this needs `or(isNull(…), …)`).
function excludeShared(shared: readonly AssetId[]): SQL | undefined {
  return shared.length === 0 ? undefined : notInArray(characters.avatarAssetId, [...shared]);
}

interface AvatarVector {
  readonly generationId: EmbedGenerationId;
  readonly fingerprint: string | null;
  readonly contentHash: string;
  readonly characterId: CharacterId;
  readonly name: string;
  readonly avatarHash: string;
  readonly model: string;
  readonly embedding: Float32Array;
}

/** Every non-synthetic owner character's current-avatar visual vector, excluding shared/default avatars. */
export async function readOwnedAvatarVectors(db: Db, ownerId: UserId): Promise<AvatarVector[]> {
  const shared = await sharedAvatarAssetIds(db, ownerId);
  return await db
    .select({
      generationId: imageEmbeddings.generationId,
      fingerprint: embedGenerations.fingerprint,
      contentHash: imageEmbeddings.contentHash,
      characterId: characters.id,
      name: characters.name,
      avatarHash: assets.hash,
      model: imageEmbeddings.model,
      embedding: imageEmbeddings.embedding,
    })
    .from(imageEmbeddings)
    .leftJoin(embedGenerations, and(eq(embedGenerations.id, imageEmbeddings.generationId), eq(embedGenerations.ownerId, ownerId)))
    .innerJoin(characters, eq(characters.avatarAssetId, imageEmbeddings.assetId))
    .innerJoin(assets, eq(assets.id, imageEmbeddings.assetId))
    .where(and(ownedRealCharacters(ownerId), eq(assets.ownerId, ownerId), eq(imageEmbeddings.lens, IMAGE_VECTOR_LENS), excludeShared(shared), currentImage));
}

interface PortraitPair {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly avatarHash: string;
  readonly cardVec: Float32Array;
  readonly imageVec: Float32Array;
}

/** Every non-synthetic owner character with both a card-text vector and an avatar vector in the same model
 *  space at the same width, each from its current generation, excluding shared avatars — the cross-modal
 *  portrait-alignment input (paired cosine, in-RAM). */
export async function readOwnedPortraitPairs(db: Db, ownerId: UserId, characterId?: CharacterId): Promise<PortraitPair[]> {
  const shared = await sharedAvatarAssetIds(db, ownerId);
  return await db
    .select({
      characterId: characters.id,
      name: characters.name,
      avatarHash: assets.hash,
      cardVec: characterEmbeddings.embedding,
      imageVec: imageEmbeddings.embedding,
    })
    .from(imageEmbeddings)
    .innerJoin(characters, eq(characters.avatarAssetId, imageEmbeddings.assetId))
    .innerJoin(assets, eq(assets.id, imageEmbeddings.assetId))
    .innerJoin(
      characterEmbeddings,
      and(
        eq(characterEmbeddings.characterId, characters.id),
        eq(characterEmbeddings.model, imageEmbeddings.model),
        eq(characterEmbeddings.dim, imageEmbeddings.dim),
      ),
    )
    .where(
      and(
        ownedRealCharacters(ownerId),
        eq(assets.ownerId, ownerId),
        eq(imageEmbeddings.lens, IMAGE_VECTOR_LENS),
        excludeShared(shared),
        currentImage,
        currentCard,
        ...(characterId === undefined ? [] : [eq(characters.id, characterId)]),
      ),
    );
}

interface CaptionRow {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly avatarHash: string;
  readonly caption: string | null;
  readonly captionMeta: ImageCaptionMeta | null;
}

// `extra` is an allowlisted json path the verb resolves (never caller-derived).
async function captionRows(db: Db, ownerId: UserId, extra?: SQL): Promise<CaptionRow[]> {
  const shared = await sharedAvatarAssetIds(db, ownerId);
  const rows = await db
    .select({
      characterId: characters.id,
      name: characters.name,
      avatarHash: assets.hash,
      caption: imageAnalyses.caption,
      captionMeta: imageAnalyses.captionMeta,
    })
    .from(imageEmbeddings)
    .innerJoin(characters, eq(characters.avatarAssetId, imageEmbeddings.assetId))
    .innerJoin(assets, eq(assets.id, imageEmbeddings.assetId))
    .innerJoin(imageAnalyses, and(eq(imageAnalyses.assetId, assets.id), eq(imageAnalyses.contentHash, assets.hash)))
    .where(
      and(ownedRealCharacters(ownerId), eq(assets.ownerId, ownerId), eq(imageEmbeddings.lens, IMAGE_CAPTION_LENS), excludeShared(shared), currentImage, extra),
    )
    .orderBy(asc(characters.name));
  // Stored caption metadata that is not JSON is a lost analysis: the row keeps its caption and reads no metadata.
  return rows.map((row) => ({ ...row, captionMeta: row.captionMeta instanceof UnreadableJsonText ? null : row.captionMeta }));
}

/** Every non-synthetic owner character's captioned-avatar row (the `imageFacets` tally + visual labels). */
export async function readOwnedCaptionRows(db: Db, ownerId: UserId): Promise<CaptionRow[]> {
  return await captionRows(db, ownerId);
}

/** The most image refusals one read returns: a library of stored images is unbounded, and the newest are the ones a person acts on. */
const IMAGE_SKIPS_LIMIT = 200;

/** The owner's stored images the indexer refused, newest first. Ownership derives from the asset the skip row names. */
export async function readOwnedImageSkips(db: Db, ownerId: UserId): Promise<ImageSkip[]> {
  return await db
    .select({
      assetId: imageIndexSkips.assetId,
      reason: imageIndexSkips.reason,
      width: imageIndexSkips.width,
      height: imageIndexSkips.height,
      skippedAt: imageIndexSkips.createdAt,
    })
    .from(imageIndexSkips)
    .innerJoin(assets, eq(assets.id, imageIndexSkips.assetId))
    .where(eq(assets.ownerId, ownerId))
    .orderBy(desc(imageIndexSkips.createdAt), asc(imageIndexSkips.assetId))
    .limit(IMAGE_SKIPS_LIMIT);
}

/** The owner's captioned avatars whose caption_meta matches one allowlisted facet path. */
export async function readCaptionRowsByFacet(
  db: Db,
  ownerId: UserId,
  sel: { readonly path: string; readonly isList: boolean; readonly value: string },
): Promise<CaptionRow[]> {
  const predicate = sel.isList
    ? sql`EXISTS (SELECT 1 FROM json_each(${readableJson(imageAnalyses.captionMeta)}, ${sel.path}) je WHERE je.value = ${sel.value})`
    : sql`json_extract(${readableJson(imageAnalyses.captionMeta)}, ${sel.path}) = ${sel.value}`;
  return await captionRows(db, ownerId, predicate);
}

// ── similarity (similar-chats: per-chat segment centroids, in-RAM) ────────────
// No precomputed per-chat centroid store — derived from raw segment embeddings at request time. Loading a
// heavy user's entire segment corpus per call is an OOM risk, so the candidate set is capped (see below).
const SIMILAR_CHATS_SEG_CAP = 20_000;

interface OwnedSegmentVector {
  readonly chatId: ChatId;
  readonly model: string;
  readonly embedding: Float32Array;
  readonly title: string | null;
}

/** The owner's verbatim segment vectors for the similar-chats centroid scan — the target chat's segments
 *  always, then the most-recent segments across the owner's other hosted chats, up to {@link SIMILAR_CHATS_SEG_CAP} rows total. */
export async function readOwnedSegmentVectorsByChat(db: Db, ownerId: UserId, targetChatId: ChatId): Promise<OwnedSegmentVector[]> {
  return await db
    .select({
      chatId: chatSegments.chatId,
      model: chatSegments.model,
      embedding: chatSegments.embedding,
      title: chats.title,
    })
    .from(chatSegments)
    .innerJoin(chats, eq(chats.id, chatSegments.chatId))
    .innerJoin(
      chatParticipants,
      and(
        eq(chatParticipants.chatId, chatSegments.chatId),
        eq(chatParticipants.kind, "human"),
        inArray(chatParticipants.role, HOST_ROLES),
        eq(chatParticipants.userId, ownerId),
        isNull(chatParticipants.leftSeq),
      ),
    )
    .where(currentSegment)
    // Target chat first (its rows are never evicted by the cap), then recency for the rest.
    .orderBy(desc(eq(chatSegments.chatId, targetChatId)), desc(chatSegments.createdAt))
    .limit(SIMILAR_CHATS_SEG_CAP);
}

/** Representative source rows remain scoped at the cluster read boundary. */
export async function readThemeClusterDigestIds(db: Db, ownerId: UserId, themeClusterId: ThemeClusterId, limit: number): Promise<readonly ChatDigestId[]> {
  const rows = await db
    .select({ id: chatDigests.id })
    .from(digestThemeAssignments)
    .innerJoin(themeClusters, ownedThemeCluster(ownerId, themeClusterId))
    .innerJoin(chatDigests, eq(chatDigests.id, digestThemeAssignments.digestId))
    .orderBy(asc(chatDigests.chatId), asc(chatDigests.tier), asc(chatDigests.blockIdx), asc(chatDigests.id))
    .limit(limit);
  return rows.map((row) => row.id);
}
