// domain/imagery/persistence/queries — all imagery_generations db access. Store-then-provenance order
// (verb): a crash between leaves a benign unreferenced blob, never a provenance row pointing at nothing.
// The provenance rows are also the stats rebuild's image-spend canon, so they commit with the spend delta.
// Ownership is NOT a column on this table (D20) — it DERIVES via `asset_id → assets.ownerId`; the reuse
// lookup + the provenance read both JOIN `assets` and gate on `ownerId` (no cross-owner leak, no ownerId dup).

import type { PromptTemplateMode } from "@orb/contracts/imagery";
import type { GenerationUsage, ProviderId } from "@orb/contracts/inference";
import { costDetailsSchema, responseCacheSchema, tokenDetailsSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { assets, imageryGenerations } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { AssetId, CharacterId, ChatId, ImageryCallId, ImageryGenerationId, ModelId, UserConnectionId, UserId } from "@orb/kit/ids";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { GenerationProvenance, ReuseRow } from "../contract/results.ts";

interface InsertGenerationInput {
  readonly id: ImageryGenerationId;
  readonly callId: ImageryCallId;
  readonly assetId: AssetId;
  readonly chatId: ChatId | null;
  readonly mode: PromptTemplateMode;
  readonly subjectCharacterId: CharacterId | null;
  readonly identityHash: string | null;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly model: ModelId;
  readonly providerId: ProviderId;
  readonly connectionId: UserConnectionId;
  readonly costUsd: number | null;
  readonly usage: GenerationUsage;
  readonly edited: boolean;
  readonly createdAt: number;
  readonly genTimeMs: number;
}

/** The provenance row's INSERT, unexecuted: the caller commits it in one batch with the generation's stats
 *  delta, because this row is the canon the stats rebuild re-derives image spend from. */
export function insertGenerationStatement(db: Db, input: InsertGenerationInput): BatchStmt {
  return db.insert(imageryGenerations).values({
    id: input.id,
    assetId: input.assetId,
    chatId: input.chatId,
    mode: input.mode,
    subjectCharacterId: input.subjectCharacterId,
    identityHash: input.identityHash,
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    model: input.model,
    provider: input.providerId,
    connectionId: input.connectionId,
    costUsd: input.costUsd,
    servedModel: input.usage.servedModel,
    tokensIn: input.usage.tokensIn,
    tokensOut: input.usage.tokensOut,
    reasoningTokens: input.usage.reasoningTokens,
    cacheReadTokens: input.usage.cacheReadTokens,
    cacheWriteTokens: input.usage.cacheWriteTokens,
    costProvenance: input.usage.costProvenance,
    costDetails: input.usage.costDetails,
    tokenDetails: input.usage.tokenDetails,
    responseCache: input.usage.responseCache ?? null,
    edited: input.edited,
    createdAt: input.createdAt,
    callId: input.callId,
    importHash: null,
    importSource: null,
    genTimeMs: input.genTimeMs,
  });
}

interface ReuseLookupInput {
  readonly ownerId: UserId;
  readonly subjectCharacterId: CharacterId;
  readonly mode: PromptTemplateMode;
  readonly identityHash: string;
  /** Only generations made in this chat: a member running as the room host reuses no picture from elsewhere. */
  readonly chatId?: ChatId;
  /** Only generations made at or after this epoch-ms instant: a floored member's history floor. */
  readonly createdSince?: number;
}

/** B2 reuse lookup (doc 03 §4.4): the images of the NEWEST generation matching the owner + subject + mode +
 *  identityHash tuple, and the chat and the earliest creation instant when they are named. Returns EVERY row of that generation (an n=4 call → 4 rows) so
 *  a fanned-out prior generation replays all its images; an empty array on no match. Owner-scoped through the
 *  `assets` join. */
export async function findReusableGeneration(db: Db, input: ReuseLookupInput): Promise<ReuseRow[]> {
  const rows = await db
    .select({
      assetId: imageryGenerations.assetId,
      createdAt: imageryGenerations.createdAt,
      callId: imageryGenerations.callId,
    })
    .from(imageryGenerations)
    .innerJoin(assets, eq(assets.id, imageryGenerations.assetId))
    .where(
      and(
        eq(assets.ownerId, input.ownerId),
        eq(imageryGenerations.subjectCharacterId, input.subjectCharacterId),
        eq(imageryGenerations.mode, input.mode),
        eq(imageryGenerations.identityHash, input.identityHash),
        input.chatId === undefined ? undefined : eq(imageryGenerations.chatId, input.chatId),
        input.createdSince === undefined ? undefined : gte(imageryGenerations.createdAt, input.createdSince),
      ),
    )
    .orderBy(desc(imageryGenerations.createdAt));
  const newest = rows[0];
  if (newest === undefined) {
    return [];
  }
  // Tied timestamps can belong to different calls; only historical rows lack a real call identity.
  return rows
    .filter((row) => (newest.callId === null ? row.callId === null && row.createdAt === newest.createdAt : row.callId === newest.callId))
    .map((row) => ({ assetId: row.assetId }));
}

/** The owner's generated images whose prompt opens with `promptStartsWith`, newest first. Owner-scoped through the
 *  `assets` join. The prefix is compared as a string, never as a pattern, so none of its characters is special. */
export async function listGeneratedByPrompt(db: Db, ownerId: UserId, promptStartsWith: string, limit: number): Promise<readonly AssetId[]> {
  const rows = await db
    .select({ assetId: imageryGenerations.assetId })
    .from(imageryGenerations)
    .innerJoin(assets, eq(assets.id, imageryGenerations.assetId))
    .where(and(eq(assets.ownerId, ownerId), sql`substr(${imageryGenerations.prompt}, 1, ${promptStartsWith.length}) = ${promptStartsWith}`))
    .orderBy(desc(imageryGenerations.createdAt), desc(imageryGenerations.id))
    .limit(limit);
  return rows.map((row) => row.assetId);
}

/** Read one generated image's provenance by asset, owner-scoped through the `assets` join (doc 04 §3).
 *  `null` when the asset has no provenance row or isn't the caller's (no foreign-existence leak). */
export async function readProvenanceByAsset(db: Db, ownerId: UserId, assetId: AssetId): Promise<GenerationProvenance | null> {
  const rows = await db
    .select({
      mode: imageryGenerations.mode,
      prompt: imageryGenerations.prompt,
      negativePrompt: imageryGenerations.negativePrompt,
      model: imageryGenerations.model,
      costUsd: imageryGenerations.costUsd,
      servedModel: imageryGenerations.servedModel,
      tokensIn: imageryGenerations.tokensIn,
      tokensOut: imageryGenerations.tokensOut,
      reasoningTokens: imageryGenerations.reasoningTokens,
      cacheReadTokens: imageryGenerations.cacheReadTokens,
      cacheWriteTokens: imageryGenerations.cacheWriteTokens,
      costProvenance: imageryGenerations.costProvenance,
      costDetails: imageryGenerations.costDetails,
      tokenDetails: imageryGenerations.tokenDetails,
      responseCache: imageryGenerations.responseCache,
      subjectCharacterId: imageryGenerations.subjectCharacterId,
      edited: imageryGenerations.edited,
      createdAt: imageryGenerations.createdAt,
    })
    .from(imageryGenerations)
    .innerJoin(assets, eq(assets.id, imageryGenerations.assetId))
    .where(and(eq(imageryGenerations.assetId, assetId), eq(assets.ownerId, ownerId)))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const {
    servedModel,
    tokensIn,
    tokensOut,
    reasoningTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costProvenance,
    costDetails,
    tokenDetails,
    responseCache,
    ...provenance
  } = row;
  return {
    ...provenance,
    usage: {
      servedModel,
      tokensIn,
      tokensOut,
      reasoningTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costProvenance,
      costDetails: costDetailsSchema.nullable().catch(null).parse(costDetails),
      tokenDetails: tokenDetailsSchema.nullable().catch(null).parse(tokenDetails),
      ...(responseCacheSchema.safeParse(responseCache).success ? { responseCache: responseCacheSchema.parse(responseCache) } : {}),
    },
  };
}
