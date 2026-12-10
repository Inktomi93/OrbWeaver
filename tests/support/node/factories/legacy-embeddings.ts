// Embedding generations an earlier build stored. Migration `0062_embed-space-facts` added `space_facts` as nullable
// text with no backfill, so every generation a launched database minted before it reads back with no facts, and the
// rebuild confirm says they were not recorded.

import { embedGenerations } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";
import type { ServerProducerRoot } from "../server.ts";

/** The owner's generations as a build before 0062 left them: none records the facts that defined its space. */
export async function plantFactlessEmbedGenerations(root: ServerProducerRoot, ownerId: UserId): Promise<void> {
  const planted = await root.db
    .update(embedGenerations)
    .set({ spaceFacts: null })
    .where(eq(embedGenerations.ownerId, ownerId))
    .returning({ id: embedGenerations.id });
  if (planted.length === 0) {
    throw new Error("the owner has no embedding generation to strip");
  }
}
