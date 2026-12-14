// verb: staleGenerationOwners — the owners whose stored target generation is no longer the one their binding
// resolves to now, or was never promoted. A user's own embedder change raises the re-index trigger at the write;
// this read catches a change no user made and a rebuild a crash stopped, so boot can re-index those owners. It also
// counts the targets the current identity no longer accepts, so boot can say what it re-indexes for. A target stored
// before the identity narrowed is accepted and has its fingerprint rewritten here, so the first boot after the switch
// re-indexes nothing for it. A disabled owner is skipped: the resolve can probe their encoder.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { admitFunder } from "@orb/contracts/identity";
import { embedDtypeOf } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { embedSpaceOf } from "@orb/kit/ids";
import { isUnresolvableBinding, storedGenerationServes, vectorSpaceFingerprint } from "#primitives/embedding-generation";
import type { EmbeddingConnectionSnapshot, EmbeddingsContext, EmbeddingsService, StaleGenerations } from "../contract/service.ts";
import { adoptNarrowedFingerprint } from "../persistence/generation.ts";
import { readGenerationTargets } from "../persistence/space-state.ts";

async function currentConnection(ctx: EmbeddingsContext, storedOwnerId: UserId, via: EmbeddingTask): Promise<EmbeddingConnectionSnapshot | null> {
  const ownerId = await admitFunder(ctx.isAccountEnabled, storedOwnerId);
  if (ownerId === null) {
    return null;
  }
  // An owner whose binding cannot resolve has nothing a re-index could embed with; any other failure propagates to the boot supervisor, which logs it once.
  try {
    // A boot read with no request above it; the resolve keeps its own deadline.
    return await ctx.resolveEmbeddingConnection(ownerId, via, { signal: new AbortController().signal });
  } catch (error) {
    if (!isUnresolvableBinding(error)) {
      throw error;
    }
    return null;
  }
}

export function createStaleGenerationOwners(ctx: EmbeddingsContext): EmbeddingsService["staleGenerationOwners"] {
  return async (): Promise<StaleGenerations> => {
    const owners = new Set<UserId>();
    let rederived = 0;
    for (const target of await readGenerationTargets(ctx.db)) {
      const connection = await currentConnection(ctx, target.ownerId, target.via);
      if (connection === null) {
        continue;
      }
      const space = embedSpaceOf(connection.model, embedDtypeOf(connection.capability));
      const served = storedGenerationServes(target, { connection, via: target.via, space });
      if (served === "legacy") {
        await adoptNarrowedFingerprint(ctx.db, target.generationId, vectorSpaceFingerprint(connection, target.via));
      }
      const idMoved = served === null;
      if (idMoved) {
        rederived += 1;
      }
      // Boot has no live sweep, so an unpromoted target is a rebuild that died mid-way: its reads refuse until
      // a sweep finishes it.
      if (!target.promoted || idMoved) {
        owners.add(target.ownerId);
      }
    }
    return { owners: [...owners], rederived };
  };
}
