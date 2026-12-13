// Durable candidate receipts and atomic generation promotion.

import type { EmbeddingTask, GenerationReceipt, VectorScope } from "@orb/contracts/embeddings";
import { VECTOR_SCOPES_BY_TASK } from "@orb/contracts/embeddings";
import type { Db } from "@orb/db";
import {
  characterEmbeddings,
  chatDigests,
  chatSegments,
  documentChunks,
  embedGenerations,
  embedGenerationTargets,
  embedSpaceState,
  imageEmbeddings,
} from "@orb/db";
import type { RowsAffectedStmt } from "@orb/db/query";
import { batchMany, batchStmt } from "@orb/db/query";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, inArray, ne, sql } from "drizzle-orm";

// The image space is written by the image embedder; every text scope by the text one.
const TASK_OF_SCOPE = {
  cards: "embed",
  memory: "embed",
  documents: "embed",
  images: "imageEmbed",
} as const satisfies Readonly<Record<VectorScope, EmbeddingTask>>;

function taskOf(scope: VectorScope): EmbeddingTask {
  return TASK_OF_SCOPE[scope];
}

function guard(ownerId: UserId, generation: GenerationReceipt): ReturnType<typeof sql> {
  const scopes = VECTOR_SCOPES_BY_TASK[generation.task];
  return sql`exists (
    select 1 from embed_generation_targets t
    where t.owner_id = ${ownerId} and t.task = ${generation.task}
      and t.generation_id = ${generation.id} and t.epoch = ${generation.epoch}
      and (select count(*) from embed_space_state s
        where s.owner_id = ${ownerId} and s.scope in (${sql.join(
          scopes.map((scope) => sql`${scope}`),
          sql`, `,
        )})
          and s.candidate_generation_id = ${generation.id} and s.candidate_epoch = ${generation.epoch}) = ${scopes.length}
  )`;
}

/** Deletes for every vector of the owner's `task` scopes that is not in generation `keep`, each behind `onlyIf`. */
interface RetireScope {
  readonly ownerId: UserId;
  readonly task: EmbeddingTask;
  readonly keep: GenerationReceipt["id"];
  readonly onlyIf: ReturnType<typeof sql>;
}

// A generation belongs to one owner and task, so the owner's vectors are the rows of their generations. Scoping
// through the producers instead would miss a chat with no present host, whose vectors the owner still funded.
function retiredVectorStatements(db: Db, { ownerId, task, keep, onlyIf }: RetireScope): RowsAffectedStmt[] {
  const retired = db
    .select({ id: embedGenerations.id })
    .from(embedGenerations)
    .where(and(eq(embedGenerations.ownerId, ownerId), eq(embedGenerations.task, task), ne(embedGenerations.id, keep)));
  if (task === "imageEmbed") {
    return [batchStmt(db.delete(imageEmbeddings).where(and(inArray(imageEmbeddings.generationId, retired), onlyIf)))];
  }
  return [
    batchStmt(db.delete(characterEmbeddings).where(and(inArray(characterEmbeddings.generationId, retired), onlyIf))),
    batchStmt(db.delete(chatSegments).where(and(inArray(chatSegments.generationId, retired), onlyIf))),
    batchStmt(db.delete(chatDigests).where(and(inArray(chatDigests.generationId, retired), onlyIf))),
    batchStmt(db.delete(documentChunks).where(and(inArray(documentChunks.generationId, retired), onlyIf))),
  ];
}

/** Every owner's stored target per task, with the connection role it embeds through and whether every scope of
 *  the task has promoted it. An unpromoted target is a rebuild in progress, or one whose sweep died. */
export async function readGenerationTargets(db: Db): Promise<
  {
    readonly ownerId: UserId;
    readonly task: EmbeddingTask;
    readonly via: EmbeddingTask;
    readonly generationId: GenerationReceipt["id"];
    readonly connectionId: UserConnectionId | null;
    readonly space: string;
    readonly fingerprint: string;
    readonly promoted: boolean;
  }[]
> {
  const targets = await db
    .select({
      ownerId: embedGenerationTargets.ownerId,
      task: embedGenerationTargets.task,
      via: embedGenerations.via,
      generationId: embedGenerationTargets.generationId,
      connectionId: embedGenerations.connectionId,
      space: embedGenerations.space,
      fingerprint: embedGenerations.fingerprint,
    })
    .from(embedGenerationTargets)
    .innerJoin(embedGenerations, eq(embedGenerations.id, embedGenerationTargets.generationId));
  const states = await db
    .select({ ownerId: embedSpaceState.ownerId, scope: embedSpaceState.scope, activeGenerationId: embedSpaceState.activeGenerationId })
    .from(embedSpaceState);
  return targets.map((target) => ({
    ...target,
    promoted: VECTOR_SCOPES_BY_TASK[target.task].every((scope) =>
      states.some((state) => state.ownerId === target.ownerId && state.scope === scope && state.activeGenerationId === target.generationId),
    ),
  }));
}

/** Every stored target in scope (one owner, or every owner for `null`), as one comparable string. Any move bumps a
 *  target's epoch, so two equal snapshots mean no target in scope moved between them. */
export async function readTargetSnapshot(db: Db, ownerId: UserId | null): Promise<string> {
  const rows = await db
    .select({ ownerId: embedGenerationTargets.ownerId, task: embedGenerationTargets.task, epoch: embedGenerationTargets.epoch })
    .from(embedGenerationTargets)
    .where(ownerId === null ? undefined : eq(embedGenerationTargets.ownerId, ownerId));
  return rows
    .map((row) => `${row.ownerId}:${row.task}:${String(row.epoch)}`)
    .toSorted()
    .join("|");
}

/**
 * Move an owner's target to a new generation and delete every vector of the old ones in the same batch, so
 * no index ever holds two generations. The scope rows lose their active generation too: reads refuse as
 * "re-indexing" until the sweeps promote the new one, rather than reading an emptied space.
 *
 * @remarks Every statement runs only when THIS batch moves the target. The batch is one transaction, so each
 * statement checks the target is still the observed `from` and the target UPDATE runs last. A resolver that
 * lost the race, even to the same `to`, writes nothing: it cannot wipe a rebuild already under way.
 *
 * @returns Whether THIS batch moved the target (its final UPDATE matched), so exactly one caller owns the rebuild.
 */
export async function switchTargetGeneration(
  db: Db,
  input: {
    readonly ownerId: UserId;
    readonly task: EmbeddingTask;
    readonly from: { readonly generationId: GenerationReceipt["id"]; readonly epoch: number };
    readonly to: GenerationReceipt["id"];
  },
): Promise<boolean> {
  const { ownerId, task, from, to } = input;
  const unmoved = sql`exists (
    select 1 from embed_generation_targets t
    where t.owner_id = ${ownerId} and t.task = ${task} and t.generation_id = ${from.generationId} and t.epoch = ${from.epoch}
  )`;
  const results = await db.batch(
    batchMany([
      ...retiredVectorStatements(db, { ownerId, task, keep: to, onlyIf: unmoved }),
      batchStmt(
        db
          .update(embedSpaceState)
          .set({ activeGenerationId: null, candidateGenerationId: null, candidateEpoch: null })
          .where(and(eq(embedSpaceState.ownerId, ownerId), inArray(embedSpaceState.scope, [...VECTOR_SCOPES_BY_TASK[task]]), unmoved)),
      ),
      batchStmt(
        db
          .update(embedGenerationTargets)
          .set({ generationId: to, epoch: from.epoch + 1 })
          .where(
            and(
              eq(embedGenerationTargets.ownerId, ownerId),
              eq(embedGenerationTargets.task, task),
              eq(embedGenerationTargets.generationId, from.generationId),
              eq(embedGenerationTargets.epoch, from.epoch),
            ),
          ),
      ),
    ]),
  );
  return (results.at(-1)?.rowsAffected ?? 0) > 0;
}

/** Record one successful scope and atomically promote when every required scope proves this target. The
 *  promotion also deletes any old-generation row a write already in flight at the switch landed afterwards.
 *  @returns Whether THIS call promoted the target: false when a scope is still missing or a move won the race. */
export async function markGenerationComplete(
  db: Db,
  input: {
    readonly ownerId: UserId;
    readonly scope: VectorScope;
    readonly generation: GenerationReceipt;
    readonly now: number;
    readonly onlyIf?: SQL | undefined;
  },
): Promise<boolean> {
  if (taskOf(input.scope) !== input.generation.task) {
    throw new DomainInternalFaultError(`scope ${input.scope} does not belong to ${input.generation.task}`);
  }
  const target = await db
    .select({ generationId: embedGenerationTargets.generationId, epoch: embedGenerationTargets.epoch })
    .from(embedGenerationTargets)
    .where(and(eq(embedGenerationTargets.ownerId, input.ownerId), eq(embedGenerationTargets.task, input.generation.task)))
    .limit(1);
  const currentTarget = target[0];
  if (currentTarget === undefined || currentTarget.generationId !== input.generation.id || currentTarget.epoch !== input.generation.epoch) {
    return false;
  }

  const candidate = db
    .insert(embedSpaceState)
    .select(
      db
        .select({
          ownerId: embedGenerationTargets.ownerId,
          scope: sql<VectorScope>`${input.scope}`.as("scope"),
          activeGenerationId: sql<string | null>`null`.as("active_generation_id"),
          candidateGenerationId: embedGenerationTargets.generationId,
          candidateEpoch: embedGenerationTargets.epoch,
          completedAt: sql<number>`${input.now}`.as("completed_at"),
        })
        .from(embedGenerationTargets)
        .where(
          and(
            eq(embedGenerationTargets.ownerId, input.ownerId),
            eq(embedGenerationTargets.task, input.generation.task),
            eq(embedGenerationTargets.generationId, input.generation.id),
            eq(embedGenerationTargets.epoch, input.generation.epoch),
            input.onlyIf,
          ),
        ),
    )
    .onConflictDoUpdate({
      target: [embedSpaceState.ownerId, embedSpaceState.scope],
      set: { candidateGenerationId: input.generation.id, candidateEpoch: input.generation.epoch, completedAt: input.now },
    });
  const required = VECTOR_SCOPES_BY_TASK[input.generation.task];
  if (input.onlyIf !== undefined) {
    const active = await db
      .select({ scope: embedSpaceState.scope, id: embedSpaceState.activeGenerationId })
      .from(embedSpaceState)
      .where(eq(embedSpaceState.ownerId, input.ownerId));
    const alreadyActive = required.every((scope) => active.some((row) => row.scope === scope && row.id === input.generation.id));
    const promotionGuard = sql`${guard(input.ownerId, input.generation)} and ${input.onlyIf}`;
    // A refused empty claim must not leave a candidate for an unrelated later scope to promote.
    const results = await db.batch(batchMany([batchStmt(candidate), ...generationPromotionStatements(db, input, promotionGuard)]));
    if (results[0].rowsAffected === 0) {
      throw new DomainInternalFaultError("empty owner memory scope or target changed before completion");
    }
    return !alreadyActive && (results.at(-1)?.rowsAffected ?? 0) > 0;
  }
  await candidate;

  const rows = await db
    .select({
      scope: embedSpaceState.scope,
      activeGenerationId: embedSpaceState.activeGenerationId,
      generationId: embedSpaceState.candidateGenerationId,
      epoch: embedSpaceState.candidateEpoch,
    })
    .from(embedSpaceState)
    .where(eq(embedSpaceState.ownerId, input.ownerId));
  if (!required.every((scope) => rows.some((row) => row.scope === scope && row.generationId === input.generation.id && row.epoch === input.generation.epoch))) {
    return false;
  }
  // A single-scope task re-proves its active target on every pass; that re-completion is not a promotion.
  const alreadyActive = required.every((scope) => rows.some((row) => row.scope === scope && row.activeGenerationId === input.generation.id));

  const results = await db.batch(batchMany(generationPromotionStatements(db, input, guard(input.ownerId, input.generation))));
  return !alreadyActive && (results.at(-1)?.rowsAffected ?? 0) > 0;
}

function generationPromotionStatements(
  db: Db,
  input: Pick<Parameters<typeof markGenerationComplete>[1], "ownerId" | "generation" | "now">,
  promotionGuard: SQL,
): RowsAffectedStmt[] {
  const required = VECTOR_SCOPES_BY_TASK[input.generation.task];
  const statements: RowsAffectedStmt[] = retiredVectorStatements(db, {
    ownerId: input.ownerId,
    task: input.generation.task,
    keep: input.generation.id,
    onlyIf: promotionGuard,
  });
  statements.push(
    batchStmt(
      db
        .update(embedSpaceState)
        .set({ activeGenerationId: input.generation.id, candidateGenerationId: null, candidateEpoch: null, completedAt: input.now })
        .where(and(eq(embedSpaceState.ownerId, input.ownerId), inArray(embedSpaceState.scope, [...required]), promotionGuard)),
    ),
  );
  return statements;
}

/** Every logical row present in an older generation has a replacement in this generation. */
