// @subject packages/server/src/domain/connection/contract/stored.ts
// A stored declaration another build wrote is planted directly: the current create verb cannot produce it.

import { modelIdSchema, providerIdSchema, SUMMARIZE_CONCURRENCY_MAX } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { sql } from "drizzle-orm";

test("stored summarize compatibility clamps only its cap and leaves the persisted declaration unchanged", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  const declaration = JSON.stringify({ kind: "generation", features: { concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX + 1, embed: 3 } } });
  await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);

  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual({
    kind: "generation",
    features: { concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX, embed: 3 } },
  });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });

  const rejected = JSON.stringify({ kind: "generation", features: { concurrency: { summarize: 0, embed: 3 } } });
  await db.run(sql`update user_connections set declared = ${rejected} where id = ${row.id}`);
  await expect(ownerCaller.connection.get({ connectionId: row.id })).rejects.toThrow("stored connection could not be read");
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: rejected });
});

test("a stored declared path the parse now refuses reads as unset, a plain one as written, and the bytes stay", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  const plain = { keyCheckPath: "/v1/me", rerankPath: "/rerank", sleep: { isSleepingPath: "/is_sleeping", wakePath: "/wake_up" } };
  const offOrigin = {
    keyCheckPath: "//evil.example/me",
    rerankPath: ".evil.example/collect",
    sleep: { isSleepingPath: "/is_sleeping", wakePath: "/\\evil.example/wake" },
  };
  const states = [
    { features: { ...offOrigin, detectServer: false }, reads: { detectServer: false } },
    { features: { ...plain, detectServer: false }, reads: { ...plain, detectServer: false } },
  ];
  for (const { features, reads } of states) {
    const declaration = JSON.stringify({ kind: "generation", features });
    await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);
    expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual({ kind: "generation", features: reads });
    expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });
  }
});

test("a stored boolean modality estimate reads as unset instead of failing the row", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  // Another build stored the old whole-set boolean; the members it named are still readable beside it.
  const declaration = JSON.stringify({ kind: "generation", generation: { input: ["text", "image"], modalitiesEstimated: true } });
  await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);

  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual({ kind: "generation", generation: { input: ["text", "image"] } });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });
});

test("a stored embedding or rerank mark key reads as no key instead of failing the row, and the bytes stay", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  // Another build stored the marks the fact record replaced; the stated values beside them still read.
  const stored = [
    {
      declared: { kind: "embedding", embedding: { dims: 768, dimsEstimated: true, windowEstimated: true } },
      reads: { kind: "embedding", embedding: { dims: 768 } },
    },
    { declared: { kind: "rerank", rerank: { maxInputTokens: 512, windowEstimated: true } }, reads: { kind: "rerank", rerank: { maxInputTokens: 512 } } },
  ];
  for (const { declared, reads } of stored) {
    const declaration = JSON.stringify(declared);
    await db.run(sql`update user_connections set declared = ${declaration} where id = ${row.id}`);
    expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toEqual(reads);
    expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: declaration });
  }
});

test("a stored structured boolean reads as the carriers it meant, and the bytes stay", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  // 4660 replaced the boolean with the carriers a route accepts. A row another build stored says `true` or `false`, and
  // each keeps its statement: `true` was "accepts a schema-constrained reply", `false` was "accepts none".
  const yes = JSON.stringify({ kind: "generation", generation: { output: { maxTokens: { min: 1, max: 4096 }, structured: true, modalities: ["text"] } } });
  await db.run(sql`update user_connections set declared = ${yes} where id = ${row.id}`);
  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toMatchObject({ generation: { output: { structured: ["schema"] } } });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: yes });

  const no = JSON.stringify({ kind: "generation", generation: { output: { maxTokens: { min: 1, max: 4096 }, structured: false, modalities: ["text"] } } });
  await db.run(sql`update user_connections set declared = ${no} where id = ${row.id}`);
  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toMatchObject({ generation: { output: { structured: [] } } });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: no });
});

test("image leaves stored flat read as their own block, and the bytes stay", async ({ db, ownerCaller }) => {
  const row = await ownerCaller.connection.create({
    providerId: providerIdSchema.parse("openrouter"),
    credentialId: null,
    baseUrl: null,
    model: modelIdSchema.parse("openai/gpt-4o-mini"),
  });
  // 4682 moved the image leaves out of the flat generation block. A row another build stored carries them flat, so the
  // read lifts them into the block the capability now states.
  const legacy = JSON.stringify({
    kind: "generation",
    generation: { imageEdit: true, imageSizes: ["1K", "2K"], imageAspectRatios: ["1:1", "16:9"], output: { modalities: ["image"] } },
  });
  await db.run(sql`update user_connections set declared = ${legacy} where id = ${row.id}`);
  expect((await ownerCaller.connection.get({ connectionId: row.id })).declared).toMatchObject({
    generation: { image: { edit: true, sizes: ["1K", "2K"], aspectRatios: ["1:1", "16:9"] } },
  });
  expect(await db.get<{ declared: string }>(sql`select declared from user_connections where id = ${row.id}`)).toEqual({ declared: legacy });
});
