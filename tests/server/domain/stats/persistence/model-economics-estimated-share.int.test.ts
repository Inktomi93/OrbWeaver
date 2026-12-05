// @subject packages/server/src/domain/stats/substrate/selected-cost-samples.ts
// The per-(character, model) economics discovery's routes read carry the estimated share of their cost: a reply whose
// usage legs were priced from a route's rate counts as estimated, and a reply stored with only its own cost columns
// counts as estimated exactly when its provenance says so.
import type { TokenProvenance } from "@orb/contracts/chat";
import { messageVariants } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { sdkRoom } from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";

const REPLY_USD = 0.25;
const STORED_USD = 0.4;

test("a route's economics count a reply's cost as estimated by its legs, or by its own provenance when it has none", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: REPLY_USD } });
  const { h } = fixture;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = sent.messages.find((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  const economics = async (): Promise<unknown> => {
    const [row] = await h.root.services.stats.characterModelEconomics(h.owner.userId);
    return { costUsd: row?.costUsd, estimatedCostUsd: row?.estimatedCostUsd };
  };
  // The subscription's cost is computed from its rates, so the legs mark all of it estimated.
  expect(await economics()).toEqual({ costUsd: REPLY_USD, estimatedCostUsd: REPLY_USD });

  const storeWithoutLegs = async (costProvenance: TokenProvenance, costUsd: number | null = STORED_USD): Promise<void> => {
    await h.root.db
      .update(messageVariants)
      .set({ metadata: sql`json_remove(${messageVariants.metadata}, '$.usageLegs')`, costUsd, costProvenance })
      .where(eq(messageVariants.id, reply.selectedVariantId));
  };
  await storeWithoutLegs("measured");
  expect(await economics()).toEqual({ costUsd: STORED_USD, estimatedCostUsd: 0 });
  await storeWithoutLegs("estimated");
  expect(await economics()).toEqual({ costUsd: STORED_USD, estimatedCostUsd: STORED_USD });
  // A reply with no cost leaves the route's cost unknown, never a measured zero.
  await storeWithoutLegs("unrecorded", null);
  expect(await economics()).toEqual({ costUsd: null, estimatedCostUsd: null });
});
