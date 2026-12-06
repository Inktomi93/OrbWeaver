// domain/buddy/persistence/spend — the spend ledger charge every priced buddy call makes. A priced call leaves no canon
// row of its own, so its money lands in the ledger. A crash between the entry and this charge loses the charge only:
// a workspace's limit reads its spend from the entries.

import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { UserId } from "@orb/kit/ids";
import type { BuddyStepUsage } from "../contract/loop.ts";
import { BUDDY_SPEND_KIND } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";

export async function chargeSpend(
  ctx: Pick<BuddyContext, "db" | "recordLedgerSpend" | "now">,
  ownerUserId: UserId,
  usage: BuddyStepUsage,
  metered: boolean,
): Promise<void> {
  if (!metered || usage.costUsd === null || usage.costUsd <= 0) {
    return;
  }
  const stmts: BatchStmt[] = [];
  ctx.recordLedgerSpend(stmts, ctx.db, {
    kind: BUDDY_SPEND_KIND,
    ownerId: ownerUserId,
    costUsd: usage.costUsd,
    estimated: usage.costProvenance === "estimated",
    now: ctx.now(),
  });
  await ctx.db.batch(batchMany(stmts));
}
