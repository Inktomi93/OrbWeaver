// @subject packages/server/src/domain/connection/contract/stored.ts
// A stored declaration another build wrote is planted directly: the current create verb cannot produce it. A shape an
// earlier build stored is rewritten by its migration (`tests/db/migrations/stored-declaration-shapes-replay.int.test.ts`),
// so the read lifts nothing: a declaration the parse refuses reads as unreadable and its bytes stay.

import { modelIdSchema, OPENROUTER_PROVIDER_ID, providerIdSchema, SUMMARIZE_CONCURRENCY_MAX } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { sql } from "drizzle-orm";

test("a stored declaration the parse refuses is unreadable, a lifted shape included, and the bytes stay", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-6-luna"),
  });
  // The control: a current declaration reads back as written.
  const current = { kind: "generation", server: { concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX, embed: 3 } } };
  await db.run(sql`update user_connections set declared = ${JSON.stringify(current)} where id = ${row.id}`);
  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual(current);

  // Each shape the read once lifted: its migration rewrites it, so a row still holding it is refused, never read lifted.
  const refused = [
    { kind: "generation", server: { concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX + 1 } } },
    { kind: "generation", server: { keyCheckPath: "//evil.example/me" } },
    { kind: "embedding", embedding: { dims: 768, dimsEstimated: true } },
    { kind: "generation", generation: { output: { maxTokens: { min: 1, max: 4096 }, structured: true, modalities: ["text"] } } },
  ];
  for (const declared of refused) {
    const declaration = JSON.stringify(declared);
    await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);
    await expect(ownerCaller.connection.get({ connectionId: row.id })).rejects.toThrow("stored connection could not be read");
    expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });
  }
});

test("a stored boolean modality estimate reads as unset instead of failing the row", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-6-luna"),
  });
  // Another build stored the old whole-set boolean; the members it named are still readable beside it.
  const declaration = JSON.stringify({ kind: "generation", generation: { input: ["text", "image"], modalitiesEstimated: true } });
  await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);

  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual({ kind: "generation", generation: { input: ["text", "image"] } });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });
});
