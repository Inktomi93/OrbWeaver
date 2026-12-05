// @subject packages/server/src/domain/stats/substrate/rebuild-rollups.ts
// A reply's usage legs stored before an unrecorded cost carried its reason rebuild to the same stats as the same facts
// stored after: the old shape reads as `unstated`, so a priced leg beside it keeps its spend through Recompute.
import { messageVariants } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { sdkRoom } from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";

const PRICED_USD = 0.25;

test("a priced leg beside an unrecorded leg in the old stored shape keeps its spend through Recompute", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: PRICED_USD } });
  const { h } = fixture;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = sent.messages.find((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  const row = await h.root.db.select().from(messageVariants).where(eq(messageVariants.id, reply.selectedVariantId)).get();
  const priced = row?.metadata?.usageLegs?.[0];
  if (row?.metadata === undefined || row.metadata === null || priced === undefined) {
    throw new Error("the reply stored no usage leg");
  }
  // The leg as the projection wrote an unpriced call before reasons were kept: no figure and no sidecar.
  const legacyUnrecorded = { ...priced, tokensIn: 5, tokensOut: 5, costUsd: null, costDetails: null, costProvenance: "unrecorded" };
  const rebuiltWith = async (second: unknown): Promise<unknown> => {
    await h.root.db
      .update(messageVariants)
      // The old leg shape is not a value the column's type admits, so it is written as the stored JSON text.
      .set({
        metadata: sql`json(${JSON.stringify({ ...row.metadata, usageLegs: [priced, second] })})`,
        costUsd: null,
        costProvenance: "unrecorded",
        costDetails: null,
      })
      .where(eq(messageVariants.id, reply.selectedVariantId));
    await h.root.services.stats.reconcile(h.owner.userId);
    const overview = await h.root.services.stats.overview(h.owner.userId);
    return { costUsd: overview?.costUsd, tokensIn: overview?.tokensIn, tokensOut: overview?.tokensOut };
  };
  const current = await rebuiltWith({ ...legacyUnrecorded, costDetails: { unpricedReason: "unstated" } });
  expect(current).toMatchObject({ costUsd: PRICED_USD });
  expect(await rebuiltWith(legacyUnrecorded)).toEqual(current);
});
