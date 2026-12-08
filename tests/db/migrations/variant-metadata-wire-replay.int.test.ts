// A variant's provider sidecar is keyed by the wire that served it. Its parse is one closed union, and a failed parse
// degrades the whole metadata blob to empty, so a row left in the provider-keyed shape would also lose its reasoning
// window. Each case seeds a sidecar as a past writer stored it, then reads it back through the production parse after
// the chain runs. A provider with a first-party arm maps to its wire; any other value moves whole into the `unknown`
// arm, and nothing is set to null. Red: before the migration lands, every old sidecar reads back as an empty blob.
// @subject packages/db/src/schema/chat.ts

import type { VariantMetadata } from "@orb/contracts/chat";
import { parseVariantMetadata, VARIANT_METADATA_REASONING_MS_KEY } from "@orb/contracts/chat";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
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
const MIGRATION = "0054_variant-request-ids";
const STAMP = 1_796_000_000_000;
const REASONING_MS = 400;

/** One reply whose idx-0 variant stores `metadata` as given. Raw SQL: the chain before the migration has no
 *  `request_ids` column, so the current table type cannot write the row. */
async function seedVariant(db: Db, ids: IdSource, metadata: object): Promise<MessageVariantId> {
  const chat = await seedChatRow(db, {}, ids);
  const message = ids.typeId(ID_PREFIX.message);
  const variant: MessageVariantId = ids.typeId(ID_PREFIX.messageVariant);
  await db.run(
    sql`insert into messages (id, chat_id, seq, role, kind, initiator, automation_depth, excluded_from_prompt, created_at) values (${message}, ${chat.id}, 1, 'assistant', 'standard', 'human', 0, 0, ${STAMP})`,
  );
  await db.run(
    sql`insert into message_variants (id, message_id, idx, content, metadata, created_at) values (${variant}, ${message}, 0, 'reply', ${JSON.stringify(metadata)}, ${STAMP})`,
  );
  return variant;
}

async function metadataOf(db: Db, id: MessageVariantId): Promise<VariantMetadata> {
  const [row] = await db.select({ metadata: messageVariants.metadata }).from(messageVariants).where(eq(messageVariants.id, id));
  return parseVariantMetadata(present(row).metadata);
}

interface StoredCase {
  readonly name: string;
  /** The sidecar as a past writer stored it. */
  readonly stored: object;
  readonly expected: VariantMetadata["providerMetadata"];
}

// The owner's database holds only the router arm; the other shapes are the ones past writers emitted.
const CASES: readonly StoredCase[] = [
  {
    name: "a router sidecar keeps its upstream vendor and charge on the openai-compat wire",
    stored: { provider: OPENROUTER_PROVIDER_ID, upstreamProvider: "Anthropic", upstreamCost: 0.0009 },
    expected: { wire: "openai-compat", upstreamProvider: "Anthropic", upstreamCost: 0.0009 },
  },
  {
    name: "an Anthropic sidecar keeps its TTL split and dropped-thinking count on the Messages wire",
    stored: { provider: "anthropic", cacheCreation5mTokens: 12, cacheCreation1hTokens: 30, thinkingDropped: 1 },
    expected: { wire: "anthropic-messages", cacheCreation5mTokens: 12, cacheCreation1hTokens: 30, thinkingDropped: 1 },
  },
  {
    name: "an early Anthropic sidecar whose cache totals are columns now still parses on the Messages wire",
    stored: { provider: "anthropic", cacheReadTokens: 40, cacheWriteTokens: 8 },
    expected: { wire: "anthropic-messages" },
  },
  {
    name: "a subscription sidecar keeps its receipts on the agent-sdk wire",
    stored: { provider: "claude-sub", warmSpareClaimed: true, cacheCreation1hTokens: 64, numTurns: 2, servedModel: "claude-opus-5" },
    expected: { wire: "agent-sdk", warmSpareClaimed: true, cacheCreation1hTokens: 64, numTurns: 2, servedModel: "claude-opus-5" },
  },
  {
    name: "a plugin sidecar names no wire, so it moves whole into the unknown arm",
    stored: { provider: "plugin:acme", raw: { tier: "gold" } },
    expected: { wire: "unknown", raw: { provider: "plugin:acme", raw: { tier: "gold" } } },
  },
];

test.for(CASES)("$name", async (row) => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedVariant(chain.db, ids, { [VARIANT_METADATA_REASONING_MS_KEY]: REASONING_MS, providerMetadata: row.stored });
  // The control: the stored shape fails the union, and the parse drops the whole blob with it.
  expect(await metadataOf(chain.db, id)).toStrictEqual({});

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  expect(await metadataOf(chain.db, id)).toStrictEqual({ [VARIANT_METADATA_REASONING_MS_KEY]: REASONING_MS, providerMetadata: row.expected });
});

test("a variant with no sidecar, or one already keyed by wire, is left as it was", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const bare = await seedVariant(chain.db, ids, { [VARIANT_METADATA_REASONING_MS_KEY]: REASONING_MS });
  const keyed = await seedVariant(chain.db, ids, { providerMetadata: { wire: "local-light", raw: { usage: { tokens: 3 } } } });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  expect(await metadataOf(chain.db, bare)).toStrictEqual({ [VARIANT_METADATA_REASONING_MS_KEY]: REASONING_MS });
  expect(await metadataOf(chain.db, keyed)).toStrictEqual({ providerMetadata: { wire: "local-light", raw: { usage: { tokens: 3 } } } });
});
