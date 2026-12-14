// verb: updateSession — the session-config patch (the D62 Setup surface's write; one patch verb, the
// `updateCharacterSchema` precedent). It writes guidance, selection and stage config, never the session name or
// status. Every present member is RE-PARSED through its contracts schema here (the internal-boundary posture — the
// tRPC wire parse does not cover a future internal caller). `null` clears guidance, the one nullable member.
//
// `selection` IS NOT WHOLE-REPLACED — it is the one column with a SECOND writer. `applyFields` remaps
// `greetingIndexes` when an accepted rewrite removes a greeting (the session addresses greetings by
// position), so a scope-dialog save carrying a pre-remap client image used to undo that remap in the very
// next write. The patch now speaks a DELTA (`refinerySelectionPatchSchema`, three-state greetings:
// absent = keep · null = every greeting · array = exactly these) which is merged key-wise onto the stored
// value — the `mergeSheet` (rpg `patchSheet`) precedent. Do not "simplify" it back to a replace.
//
// `stageConfig` IS A DELTA TOO (`refineryStageConfigPatchSchema`): a Setup pick names only its stage, and the verb merges it onto the
// stored config, so two picks inside one round trip both land instead of the second restoring the first's stage from a stale view.

import type { RefinerySelection, RefinerySelectionPatch, RefinerySessionView, RefineryStageConfig, RefineryStageConfigPatch } from "@orb/contracts/refinery";
import { refinerySelectionPatchSchema, refinerySelectionSchema, refineryStageConfigPatchSchema, refineryStageConfigSchema } from "@orb/contracts/refinery";
import { refinerySessions } from "@orb/db";
import { DomainNotFoundError } from "@orb/kit/errors";
import { eq } from "drizzle-orm";
import type { UpdateSessionPatch } from "../contract/params.ts";
import type { RefineryContext, RefineryService } from "../contract/service.ts";
import { loadOwnedSessionRow, sessionViewOf } from "../persistence/queries.ts";
import { refineryGuidanceSchema } from "../substrate/index.ts";

export function createUpdateSession(ctx: RefineryContext): RefineryService["updateSession"] {
  return async ({ principal, sessionId, patch }) => {
    const ownerId = principal.userId;
    const row = await loadOwnedSessionRow(ctx.db, ownerId, sessionId);
    if (row === undefined) {
      throw new DomainNotFoundError({ kind: "refinery_session", id: sessionId });
    }
    await ctx.db
      .update(refinerySessions)
      // The merge basis is the HEALED selection (`sessionViewOf` — the ONE read seam), never the raw
      // column: a corrupt stored value must heal exactly as a read of it would, not throw a save.
      .set({ ...parsePatch(patch, sessionViewOf(row)), updatedAt: ctx.now() })
      .where(eq(refinerySessions.id, sessionId));
    const updated = await loadOwnedSessionRow(ctx.db, ownerId, sessionId);
    if (updated === undefined) {
      throw new DomainNotFoundError({ kind: "refinery_session", id: sessionId });
    }
    ctx.emitUserEvent(ownerId, { type: "refineryChanged" });
    return sessionViewOf(updated);
  };
}

/** The SELECTION merge (header) — key-wise onto the stored value, the `mergeSheet` (rpg `patchSheet`)
 *  precedent. `greetingIndexes` is three-state in the DELTA (`refinerySelectionPatchSchema`): absent ⇒
 *  keep what is stored (which is what preserves `applyFields`' greeting-removal remap under a scope save
 *  that never addressed greetings), `null` ⇒ every greeting (absence in the VALUE shape), an array ⇒
 *  exactly those positions. The merged WHOLE goes back through `refinerySelectionSchema` — the delta
 *  schema bounds the delta, the value schema stays the stored-shape belt. */
function mergeSelection(current: RefinerySelection, patch: RefinerySelectionPatch): RefinerySelection {
  const greetingIndexes = patch.greetingIndexes === undefined ? current.greetingIndexes : (patch.greetingIndexes ?? undefined);
  return refinerySelectionSchema.parse({
    fields: patch.fields ?? current.fields,
    ...(greetingIndexes === undefined ? {} : { greetingIndexes }),
  });
}

/** The stage-config merge: each stage the delta names replaces that stage, the others keep their stored value, so a pick that raced
 *  another write cannot undo it. The merged whole goes back through `refineryStageConfigSchema`. */
function mergeStageConfig(current: RefineryStageConfig, patch: RefineryStageConfigPatch): RefineryStageConfig {
  return refineryStageConfigSchema.parse({ ...current, ...patch });
}

/** The per-member re-parse (header): each present member through its contracts schema; `null` clears. */
function parsePatch(patch: UpdateSessionPatch, current: RefinerySessionView): Partial<typeof refinerySessions.$inferInsert> {
  const set: Partial<typeof refinerySessions.$inferInsert> = {};
  if (patch.guidance !== undefined) {
    set.guidance = patch.guidance === null ? null : refineryGuidanceSchema.parse(patch.guidance);
  }
  if (patch.selection !== undefined) {
    set.selection = mergeSelection(current.selection, refinerySelectionPatchSchema.parse(patch.selection));
  }
  if (patch.stageConfig !== undefined) {
    set.stageConfig = mergeStageConfig(current.stageConfig, refineryStageConfigPatchSchema.parse(patch.stageConfig));
  }
  return set;
}
