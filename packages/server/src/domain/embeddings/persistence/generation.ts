// Immutable encoder generations and the authoritative per-owner migration target: the rows. The resolve and move
// sequence over them is `generation/target.ts`.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { EmbedSpaceFacts } from "@orb/contracts/inference";
import { embedSpaceFactsSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { embedGenerations, embedGenerationTargets } from "@orb/db";
import type { EmbedGenerationId, UserConnectionId, UserId } from "@orb/kit/ids";
import { and, eq, isNull } from "drizzle-orm";
import type { StoredGeneration } from "#primitives/embedding-generation";

/** The owner's stored target for one task, with the generation it names. */
export interface StoredTarget {
  readonly generationId: EmbedGenerationId;
  readonly epoch: number;
  readonly generation: StoredGeneration;
  /** The facts the generation recorded at mint; `null` for one minted before they were kept. */
  readonly spaceFacts: EmbedSpaceFacts | null;
}

export async function readTarget(db: Db, ownerId: UserId, task: EmbeddingTask): Promise<StoredTarget | undefined> {
  const rows = await db
    .select({
      generationId: embedGenerationTargets.generationId,
      epoch: embedGenerationTargets.epoch,
      connectionId: embedGenerations.connectionId,
      via: embedGenerations.via,
      space: embedGenerations.space,
      fingerprint: embedGenerations.fingerprint,
      spaceFacts: embedGenerations.spaceFacts,
    })
    .from(embedGenerationTargets)
    .innerJoin(embedGenerations, eq(embedGenerations.id, embedGenerationTargets.generationId))
    .where(and(eq(embedGenerationTargets.ownerId, ownerId), eq(embedGenerationTargets.task, task)))
    .limit(1);
  const row = rows[0];
  return row === undefined
    ? undefined
    : { generationId: row.generationId, epoch: row.epoch, generation: row, spaceFacts: embedSpaceFactsSchema.safeParse(row.spaceFacts).data ?? null };
}

/** Rewrite a generation stored before the identity narrowed to the narrowed fingerprint of the same configuration,
 *  so a later feature change that defines no space cannot strand it (`storedGenerationServes`). */
export async function adoptNarrowedFingerprint(db: Db, id: EmbedGenerationId, fingerprint: string): Promise<void> {
  await db.update(embedGenerations).set({ fingerprint }).where(eq(embedGenerations.id, id));
}

/** Insert a generation, or give an existing row that recorded no space facts today's facts. */
export async function upsertGeneration(
  db: Db,
  row: Omit<typeof embedGenerations.$inferInsert, "connectionId" | "connectionRef"> & { readonly connectionId: UserConnectionId },
): Promise<void> {
  await db
    .insert(embedGenerations)
    .values({ ...row, connectionRef: row.connectionId })
    .onConflictDoUpdate({ target: embedGenerations.id, set: { spaceFacts: row.spaceFacts }, setWhere: isNull(embedGenerations.spaceFacts) });
}

/** The owner's first target for a task; a target already there wins. */
export async function insertInitialTarget(db: Db, row: typeof embedGenerationTargets.$inferInsert): Promise<void> {
  await db.insert(embedGenerationTargets).values(row).onConflictDoNothing();
}
