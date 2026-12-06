// A reply's token logprobs get a column of their own. A reply stored before the column exists keeps its prose and reads
// back with none; a reply written after it keeps its scored tokens through the production parse. Red: before the
// migration lands, the column does not exist and both reads fail.
// @subject packages/db/src/schema/chat.ts

import type { TokenLogprob } from "@orb/contracts/chat";
import { tokenLogprobSchema } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { createDb, messageVariants, runMigrations } from "@orb/db";
import type { IdSource, MessageVariantId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedChatRow } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

// Main generates the migration and prefixes its number at merge.
const MIGRATION = "0056_variant-logprobs";
const STAMP = 1_797_200_000_000;
const SCORED: readonly TokenLogprob[] = [
  { token: "Sun", logprob: -1.4, top: [{ token: "Sure", logprob: -0.52 }] },
  { token: "shine", logprob: -0.53, top: [] },
];

/** One assistant reply. Raw SQL: the chain before the migration has no `logprobs` column, so the current table type
 *  cannot write the row. */
async function seedReply(db: Db, ids: IdSource, content: string): Promise<MessageVariantId> {
  const chat = await seedChatRow(db, {}, ids);
  const message = ids.typeId(ID_PREFIX.message);
  const variant: MessageVariantId = ids.typeId(ID_PREFIX.messageVariant);
  await db.run(
    sql`insert into messages (id, chat_id, seq, role, kind, initiator, automation_depth, excluded_from_prompt, created_at) values (${message}, ${chat.id}, 1, 'assistant', 'standard', 'human', 0, 0, ${STAMP})`,
  );
  await db.run(sql`insert into message_variants (id, message_id, idx, content, created_at) values (${variant}, ${message}, 0, ${content}, ${STAMP})`);
  return variant;
}

async function storedOf(db: Db, id: MessageVariantId): Promise<{ readonly content: string; readonly logprobs: unknown }> {
  const [row] = await db
    .select({ content: messageVariants.content, logprobs: messageVariants.logprobs })
    .from(messageVariants)
    .where(eq(messageVariants.id, id));
  return present(row);
}

test("a reply stored before the column reads back with no logprobs, and one written after keeps its scored tokens", async () => {
  const ids = createIdSource(createSeededIds().next);
  await using before = await migrationsBefore(MIGRATION);
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);
  const old = await seedReply(owned.db, ids, "Sunshine.");

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  expect(await storedOf(owned.db, old)).toEqual({ content: "Sunshine.", logprobs: null });

  const fresh = await seedReply(owned.db, ids, "Sunshine again.");
  await owned.db.update(messageVariants).set({ logprobs: SCORED }).where(eq(messageVariants.id, fresh));
  expect(tokenLogprobSchema.array().parse((await storedOf(owned.db, fresh)).logprobs)).toEqual(SCORED);
});
