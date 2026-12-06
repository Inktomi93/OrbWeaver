// A reply's provider-executed tool items get a column of their own. A reply stored before the column exists keeps its
// prose and reads back with no items, so the next turn sends it as it always did; a reply written after it keeps its
// items through the production parse. Red: before the migration lands, the column does not exist and both reads fail.
// @subject packages/db/src/schema/chat.ts

import type { ProviderExecutedItem } from "@orb/contracts/chat";
import { mintToolCallId, providerExecutedItemSchema } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { createDb, messageVariants, runMigrations } from "@orb/db";
import type { IdSource, MessageId, MessageVariantId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedChatRow } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

// Main generates the migration and prefixes its number at merge.
const MIGRATION = "0055_provider-items";
const STAMP = 1_797_100_000_000;
const SEARCH = mintToolCallId("srvtoolu_1");
const ITEMS: readonly ProviderExecutedItem[] = [
  { type: "tool-call", toolCallId: SEARCH, toolName: "web_search", input: '{"query":"Paris weather"}' },
  { type: "tool-result", toolCallId: SEARCH, toolName: "web_search", result: [{ url: "https://weather.example/paris" }], isError: false },
];

/** One assistant reply. Raw SQL: the chain before the migration has no `provider_items` column, so the current table
 *  type cannot write the row. */
async function seedReply(db: Db, ids: IdSource, content: string): Promise<{ readonly message: MessageId; readonly variant: MessageVariantId }> {
  const chat = await seedChatRow(db, {}, ids);
  const message: MessageId = ids.typeId(ID_PREFIX.message);
  const variant: MessageVariantId = ids.typeId(ID_PREFIX.messageVariant);
  await db.run(
    sql`insert into messages (id, chat_id, seq, role, kind, initiator, automation_depth, excluded_from_prompt, created_at) values (${message}, ${chat.id}, 1, 'assistant', 'standard', 'human', 0, 0, ${STAMP})`,
  );
  await db.run(sql`insert into message_variants (id, message_id, idx, content, created_at) values (${variant}, ${message}, 0, ${content}, ${STAMP})`);
  return { message, variant };
}

async function storedOf(db: Db, id: MessageVariantId): Promise<{ readonly content: string; readonly providerItems: unknown }> {
  const [row] = await db
    .select({ content: messageVariants.content, providerItems: messageVariants.providerItems })
    .from(messageVariants)
    .where(eq(messageVariants.id, id));
  return present(row);
}

test("a reply stored before the column reads back with no provider items, and one written after keeps its items", async () => {
  const ids = createIdSource(createSeededIds().next);
  await using before = await migrationsBefore(MIGRATION);
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);
  const old = await seedReply(owned.db, ids, "18C and clear.");

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  expect(await storedOf(owned.db, old.variant)).toEqual({ content: "18C and clear.", providerItems: null });

  const fresh = await seedReply(owned.db, ids, "Rain tomorrow.");
  await owned.db.update(messageVariants).set({ providerItems: ITEMS }).where(eq(messageVariants.id, fresh.variant));
  expect(providerExecutedItemSchema.array().parse((await storedOf(owned.db, fresh.variant)).providerItems)).toEqual(ITEMS);
});
