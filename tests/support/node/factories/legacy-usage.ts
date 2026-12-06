// Reply cost records an earlier build stored, which the stats and message readers still heal on read.
// - Every build from v0.1.0 until unpriced reasons were kept stored an unpriced call's leg and an unpriced reply's own
//   cost with no sidecar at all; the readers take that as the `unstated` reason (`storedGenerationUsageLegSchema` in
//   `packages/contracts/src/inference/usage.ts`).
// - A reply generated before usage legs were recorded (`e255d17b5a`) keeps only its own cost columns, and the stats
//   readers fall back to them (`legacyNotionalCostSamples` in `packages/contracts/src/chat/messages.ts`).

import type { TokenProvenance } from "@orb/contracts/chat";
import { RETIRED_CANON_KIND } from "@orb/contracts/stats";
import { characterStats, dailyStats, imageryGenerations, messageVariants, modelStats, ownerStats, spendLedger } from "@orb/db";
import type { MessageVariantId, UserId } from "@orb/kit/ids";
import { and, eq, sql } from "drizzle-orm";
import type { ServerProducerRoot } from "../server.ts";

/** Append an unpriced call to the reply's stored legs as the earlier projection wrote it: a copy of the first leg with
 *  `tokens`, no figure and no sidecar. The reply's own cost turns unrecorded with no sidecar, as that build left it. */
export async function plantReasonlessUnpricedLeg(
  root: ServerProducerRoot,
  variantId: MessageVariantId,
  tokens: { readonly tokensIn: number; readonly tokensOut: number },
): Promise<void> {
  const unpriced = sql`json_set(json_extract(${messageVariants.metadata}, '$.usageLegs[0]'), '$.tokensIn', ${tokens.tokensIn}, '$.tokensOut', ${tokens.tokensOut}, '$.costUsd', json('null'), '$.costDetails', json('null'), '$.costProvenance', 'unrecorded')`;
  const planted = await root.db
    .update(messageVariants)
    .set({
      metadata: sql`json_insert(${messageVariants.metadata}, '$.usageLegs[#]', json(${unpriced}))`,
      costUsd: null,
      costProvenance: "unrecorded",
      costDetails: null,
    })
    .where(and(eq(messageVariants.id, variantId), sql`json_array_length(${messageVariants.metadata}, '$.usageLegs') > 0`))
    .returning({ id: messageVariants.id });
  if (planted.length === 0) {
    throw new Error("the reply stored no usage leg to copy");
  }
}

/** The reply's own cost as a build before unpriced reasons stored a reply it could not price: no figure, no sidecar. */
export async function plantReasonlessUnpricedVariant(root: ServerProducerRoot, variantId: MessageVariantId): Promise<void> {
  await root.db.update(messageVariants).set({ costUsd: null, costProvenance: "unrecorded", costDetails: null }).where(eq(messageVariants.id, variantId));
}

/** The owner's retired spend rows as a build before the `estimated` flag stored them: every row holds the column's default. */
export async function plantPreEstimatedFlagRetiredSpend(root: ServerProducerRoot, ownerId: UserId): Promise<void> {
  await root.db
    .update(spendLedger)
    .set({ estimated: false })
    .where(and(eq(spendLedger.ownerId, ownerId), eq(spendLedger.kind, RETIRED_CANON_KIND)));
}

/** The owner's rollup rows as a build before the estimated share left them: the four grains record no share. */
export async function plantPreEstimatedShareRollups(root: ServerProducerRoot, ownerId: UserId): Promise<void> {
  const unrecorded = { estimatedCostUsd: null };
  await root.db.update(ownerStats).set(unrecorded).where(eq(ownerStats.ownerId, ownerId));
  await root.db.update(dailyStats).set(unrecorded).where(eq(dailyStats.ownerId, ownerId));
  await root.db.update(modelStats).set(unrecorded).where(eq(modelStats.ownerId, ownerId));
  await root.db.update(characterStats).set(unrecorded).where(sql`${characterStats.characterId} IN (SELECT id FROM characters WHERE owner_id = ${ownerId})`);
}

/** The owner's picture rows with an image cost stated as estimated, as a restore stored it before an imagery file stating
 *  one was refused: the generation cannot produce that provenance, so the figure and the provenance are written here. */
export async function plantRestoredEstimatedImageCost(root: ServerProducerRoot, ownerId: UserId, costUsd: number): Promise<void> {
  await root.db
    .update(imageryGenerations)
    .set({ costUsd, costProvenance: "estimated" })
    .where(sql`${imageryGenerations.assetId} IN (SELECT id FROM assets WHERE owner_id = ${ownerId})`);
}

/** The reply as a build before usage legs stored it: no legs, only its own cost columns. */
export async function plantLeglessReplyCost(
  root: ServerProducerRoot,
  variantId: MessageVariantId,
  cost: { readonly costUsd: number | null; readonly costProvenance: TokenProvenance },
): Promise<void> {
  await root.db
    .update(messageVariants)
    .set({
      metadata: sql`json_remove(${messageVariants.metadata}, '$.usageLegs')`,
      costUsd: cost.costUsd,
      costProvenance: cost.costProvenance,
      costDetails: null,
    })
    .where(eq(messageVariants.id, variantId));
}
