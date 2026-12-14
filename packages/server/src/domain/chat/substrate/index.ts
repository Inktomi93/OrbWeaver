import type { ProseHome, ProseOverride, ProseOverrides, ProseSlotId } from "@orb/contracts";
import { isProseSlotId, proseOverrideFromLegacy } from "@orb/contracts";
import type { DatabankPassage } from "@orb/contracts/databank";
import { isHostRole } from "@orb/contracts/identity";
import { PROSE_SLOTS } from "@orb/contracts/prose";
import type { WordCut, WordCutCounts, WordCutReason } from "@orb/contracts/word-lists";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { ParticipantRole } from "@orb/kit/message-author";
import { PARTICIPANT_ROLES } from "@orb/kit/message-author";
import { z } from "zod";

export const databankPassageSchema = z.strictObject({
  documentId: typeIdSchema(ID_PREFIX.document),
  documentName: z.string(),
  charStart: z.int().nonnegative(),
  charEnd: z.int().nonnegative(),
}) satisfies z.ZodType<DatabankPassage>;

/** The participant roles that share `role`'s room authority, read from {@link isHostRole}: the list a fence takes to hold a
 *  seat to the standing it was admitted with. */
export function sameStandingRoles(role: ParticipantRole): readonly ParticipantRole[] {
  return PARTICIPANT_ROLES.filter((other) => isHostRole(other) === isHostRole(role));
}

/** Merge the per-home override blobs into the ONE home-agnostic bag `resolveProse` reads.
 *
 *  Each source is FILTERED TO THE SLOTS THAT ACTUALLY HOME THERE, which is what makes this a merge and not a
 *  cascade (D132 clause D): a key can only survive from its own storage, so two homes carrying the same id cannot
 *  produce a precedence question — the wrong one is dropped, never "loses". That also means a stale key left
 *  in a blob by a re-home is inert rather than quietly authoritative from the storage it no longer belongs to.
 *
 *  Absent/`{}` sources contribute nothing, so a caller that threads none of them gets the shipped defaults
 *  byte-for-byte — the default-identity discipline, unchanged. */
export function composeProse(sources: Readonly<Partial<Record<ProseHome, ProseOverrides | undefined>>>): ProseOverrides {
  const out: Record<string, ProseOverride | undefined> = {};
  for (const [home, overrides] of Object.entries(sources)) {
    if (overrides === undefined) {
      continue;
    }
    for (const [id, override] of Object.entries(overrides)) {
      if (override !== undefined && isProseSlotId(id) && PROSE_SLOTS[id].home === home) {
        out[id] = override;
      }
    }
  }
  return out;
}

/** Build a one-key override record from a legacy bare-string field, for the adapted slots. */
export function legacyProseOverrides(id: ProseSlotId, text: string | undefined): ProseOverrides {
  const override = proseOverrideFromLegacy(text);
  return override === undefined ? {} : { [id]: override };
}

/** The counts of `cuts`, or `undefined` when the reply took none, so a reply with no cuts carries nothing. */
export function wordCutCountsOf(cuts: readonly WordCut[] | undefined): WordCutCounts | undefined {
  if (cuts === undefined || cuts.length === 0) {
    return undefined;
  }
  const counts: Record<WordCutReason, number> = { ban: 0, push: 0 };
  for (const cut of cuts) {
    counts[cut.reason] += 1;
  }
  return counts;
}
