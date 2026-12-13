// Reply cost records an earlier build stored, which the stats and message readers still heal on read.
// - Every build from v0.1.0 until unpriced reasons were kept stored an unpriced call's leg and an unpriced reply's own
//   cost with no sidecar at all; the readers take that as the `unstated` reason (`storedGenerationUsageLegSchema` in
//   `packages/contracts/src/inference/usage.ts`).
// - A reply generated before usage legs were recorded (`e255d17b5a`) keeps only its own cost columns, and the stats
//   readers fall back to them (`legacyNotionalCostSamples` in `packages/contracts/src/chat/messages.ts`).
// - Every build before usage legs named their route stored a leg, and its observation row, with the wire alone; nothing
//   backfills a route, so the readers take the runtime fact from that wire (`isNotionalLeg` in
//   `packages/contracts/src/inference/usage.ts`).

import type { TokenProvenance } from "@orb/contracts/chat";
import { RETIRED_CANON_KIND } from "@orb/contracts/stats";
import { characterStats, chatGenerationObservations, dailyStats, messageVariants, modelStats, ownerStats, spendLedger } from "@orb/db";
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

/** The reply's usage legs as a build before legs named their route stored them: no `route`, and the wire the call ran on
 *  in `wire`, read off the route each leg names now. */
export async function plantPreRouteUsageLegs(root: ServerProducerRoot, variantId: MessageVariantId): Promise<void> {
  const planted = await root.db
    .update(messageVariants)
    .set({
      // json() restores the subtype SQLite 3.54 drops from a scalar subquery, or json_set stores the list as a string.
      metadata: sql`json_set(${messageVariants.metadata}, '$.usageLegs', json((
        SELECT json_group_array(json_remove(json_set(leg.value, '$.wire', json_extract(leg.value, '$.route.wire')), '$.route'))
        FROM json_each(${messageVariants.metadata}, '$.usageLegs') AS leg
      )))`,
    })
    .where(and(eq(messageVariants.id, variantId), sql`json_array_length(${messageVariants.metadata}, '$.usageLegs') > 0`))
    .returning({ id: messageVariants.id });
  if (planted.length === 0) {
    throw new Error("the reply stored no usage leg to rewrite");
  }
  await root.db
    .update(chatGenerationObservations)
    .set({ wire: sql`json_extract(${chatGenerationObservations.route}, '$.wire')`, route: null })
    .where(eq(chatGenerationObservations.sourceVariantId, variantId));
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
