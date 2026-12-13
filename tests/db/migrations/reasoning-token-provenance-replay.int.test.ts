// A stored reasoning count gains a mark of where it came from. A reply, a turn observation and an image generation
// stored before the column exists read back marked by what produced them: no count is `unrecorded`; a count the Claude
// subscription or Claude API runtime reported, or a turn observed on the agent-sdk wire, is `estimated`; every other count
// is `measured`. Red: before the migration lands, the column does not exist and every read fails.
// @subject packages/db/src/schema/chat.ts
// @subject packages/db/src/schema/imagery.ts

import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { chatGenerationObservations, createDb, imageryGenerations, messageVariants, runMigrations } from "@orb/db";
import type { IdSource } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedChatRow, seedUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

// Main generates the migration and prefixes its number at merge.
const MIGRATION = "0063_reasoning-token-provenance";
const STAMP = 1_797_200_000_000;
const REASONING = 42;

// Each stored reply: the provider that answered and its reasoning count, beside the mark the migration owes it.
const REPLIES = [
  { provider: "claude-sub", reasoning: REASONING, mark: "estimated" },
  { provider: "claude-api", reasoning: REASONING, mark: "estimated" },
  { provider: OPENROUTER_PROVIDER_ID, reasoning: REASONING, mark: "measured" },
  { provider: null, reasoning: REASONING, mark: "measured" },
  { provider: "claude-sub", reasoning: null, mark: "unrecorded" },
] as const;

// Each stored turn observation: its wire column, the wire its route key names, and its count.
const OBSERVATIONS = [
  { wire: "agent-sdk", route: null, reasoning: REASONING, mark: "estimated" },
  { wire: null, route: { wire: "agent-sdk", api: "agent-sdk" }, reasoning: REASONING, mark: "estimated" },
  { wire: "openai-compat", route: { wire: "openai-compat", api: "chat-completions" }, reasoning: REASONING, mark: "measured" },
  { wire: "agent-sdk", route: null, reasoning: null, mark: "unrecorded" },
] as const;

const IMAGES = [
  { reasoning: REASONING, mark: "measured" },
  { reasoning: null, mark: "unrecorded" },
] as const;

/** Raw SQL throughout: the chain before the migration has no provenance column, so today's table types cannot write
 *  these rows. */
async function seedStoredRows(db: Db, ids: IdSource): Promise<void> {
  const owner = await seedUser(db, {}, ids);
  const chat = await seedChatRow(db, {}, ids);
  for (const [seq, reply] of REPLIES.entries()) {
    const message = ids.typeId(ID_PREFIX.message);
    await db.run(
      sql`insert into messages (id, chat_id, seq, role, kind, initiator, automation_depth, excluded_from_prompt, created_at) values (${message}, ${chat.id}, ${seq + 1}, 'assistant', 'standard', 'human', 0, 0, ${STAMP})`,
    );
    await db.run(
      sql`insert into message_variants (id, message_id, idx, content, provider, reasoning_tokens, created_at) values (${ids.typeId(ID_PREFIX.messageVariant)}, ${message}, 0, ${`reply ${String(seq)}`}, ${reply.provider}, ${reply.reasoning}, ${STAMP})`,
    );
  }
  for (const [ordinal, observation] of OBSERVATIONS.entries()) {
    await db.run(
      sql`insert into chat_generation_observations (chat_id, turn_id, ordinal, funder_user_id, model, provider, route, wire, reasoning_tokens, cost_provenance, observed_at) values (${chat.id}, ${`turn-${String(ordinal)}`}, ${ordinal}, ${owner.id}, 'stored-model', 'stored-provider', ${observation.route === null ? null : JSON.stringify(observation.route)}, ${observation.wire}, ${observation.reasoning}, 'unrecorded', ${STAMP})`,
    );
  }
  for (const image of IMAGES) {
    const asset = ids.typeId(ID_PREFIX.asset);
    await db.run(sql`insert into assets (id, owner_id, mime, size, hash, uploaded_at) values (${asset}, ${owner.id}, 'image/png', 1, ${asset}, ${STAMP})`);
    await db.run(
      sql`insert into imagery_generations (id, asset_id, chat_id, mode, prompt, model, reasoning_tokens, created_at) values (${ids.typeId(ID_PREFIX.imageryGeneration)}, ${asset}, ${chat.id}, 'free', 'a lighthouse', 'stored-image-model', ${image.reasoning}, ${STAMP})`,
    );
  }
}

test("a reasoning count stored before its provenance column reads back marked by what produced it", async () => {
  const ids = createIdSource(createSeededIds().next);
  await using before = await migrationsBefore(MIGRATION);
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);
  await seedStoredRows(owned.db, ids);

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  const replies = await owned.db
    .select({ provider: messageVariants.provider, reasoning: messageVariants.reasoningTokens, mark: messageVariants.reasoningTokenProvenance })
    .from(messageVariants)
    .orderBy(messageVariants.content);
  expect(replies).toEqual(REPLIES);
  const observations = await owned.db
    .select({
      wire: chatGenerationObservations.wire,
      route: chatGenerationObservations.route,
      reasoning: chatGenerationObservations.reasoningTokens,
      mark: chatGenerationObservations.reasoningTokenProvenance,
    })
    .from(chatGenerationObservations)
    .orderBy(chatGenerationObservations.ordinal);
  expect(observations).toEqual(OBSERVATIONS);
  const images = await owned.db
    .select({ reasoning: imageryGenerations.reasoningTokens, mark: imageryGenerations.reasoningTokenProvenance })
    .from(imageryGenerations)
    .orderBy(imageryGenerations.reasoningTokens);
  expect(images).toEqual([IMAGES[1], IMAGES[0]]);
});
