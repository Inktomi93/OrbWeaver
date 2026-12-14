// Every-owner authority on NULL-owner execution, read across all tenants' rows: vectors and generations keep
// their owners, estimates write nothing, and bulk distill and theme clustering store rows only for the funding owner.
// @subject packages/server/src/domain/workloads/engine/runner.ts
// @subject packages/server/src/domain/workloads/verbs/estimate-model-calls.ts
// @subject packages/server/src/domain/discovery/persistence/embed-store-reads.ts
// @subject packages/server/src/domain/discovery/persistence/card-reads.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { DEFAULT_MEMORY_DEFAULTS } from "@orb/contracts/settings";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import { characterEmbeddings, characterSummaries, characters, embedGenerations, themeClusters, workloads } from "@orb/db";
import { DomainNotFoundError } from "@orb/kit/errors";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, seedCorpusConnections, seedRecallCorpus } from "@orb/testkit/node/composed";
import { eq, inArray } from "drizzle-orm";
import { vi } from "vitest";
import { executeAdmitted, physicalWire } from "../funding.fixtures.ts";

test("only actual NULL-owner execution carries every-owner authority, independently of a null caller", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const member = await root.requestPrincipalFor((await root.actor()).id);
  for (const principal of [owner, member]) {
    await seedCorpusConnections(root, principal);
    for (const suffix of ["first", "second"]) {
      await root.services.character.create({
        principal,
        input: createCharacterSchema.parse({
          name: suffix,
          handle: suffix,
          description: `Private writing for ${principal.userId}, ${suffix}.`,
        }),
      });
    }
    await root.app.embeddings.embedCorpus({ ownerId: principal.userId, force: true, signal: new AbortController().signal });
  }
  await root.settleBackground();
  const storedGenerations = new Map((await root.db.select().from(embedGenerations)).map((row) => [row.id, row.ownerId]));
  const storedCharacters = new Map((await root.db.select().from(characters)).map((row) => [row.id, row.ownerId]));
  for (const vector of await root.db.select().from(characterEmbeddings)) {
    expect(storedGenerations.get(vector.generationId)).toBe(storedCharacters.get(vector.characterId));
  }
  for (const principal of [owner, member]) {
    expect(await root.services.discovery.computeDuplicatePairs({ signal: new AbortController().signal, ownerId: principal.userId })).toMatchObject({
      charactersScanned: 2,
      pairsWritten: 1,
    });
  }
  const run = vi.spyOn(root.app.workloadContributions.csls, "run");
  const input = { kind: "csls", params: {} } satisfies StartWorkloadInput;
  const owned = await root.services.workloads.start({ caller: null, funderUserId: null, mode: "singular", ownerId: member.userId, input });
  const ownedMark = run.mock.calls.length;
  await executeAdmitted(root, owned.id);
  expect(run.mock.calls.slice(ownedMark).at(-1)?.[0]).toMatchObject({ ownerId: member.userId, userId: member.userId, everyOwnerRun: null });
  const storedOwned = await root.services.workloads.get({ caller: member, id: owned.id });
  expect(storedOwned).toMatchObject({ ownerId: member.userId, status: "succeeded", result: { scanned: 2, written: 2 } });
  const foreign = await root.db
    .select({ score: characterEmbeddings.hubScore })
    .from(characterEmbeddings)
    .innerJoin(characters, eq(characters.id, characterEmbeddings.characterId))
    .where(eq(characters.ownerId, owner.userId));
  expect(foreign.map((row) => row.score)).toEqual([null, null]);

  const beforeProvider = [...wire.requests];
  const audience = new AbortController();
  const ownerTick = root.app.liveBuses.user.subscribeUserEvents(owner.userId, audience.signal)[Symbol.asyncIterator]().next();
  const memberTick = root.app.liveBuses.user.subscribeUserEvents(member.userId, audience.signal)[Symbol.asyncIterator]().next();
  const bulk = await root.services.workloads.start({ caller: owner, mode: "bulk", ownerId: owner.userId, input });
  const bulkMark = run.mock.calls.length;
  try {
    await executeAdmitted(root, bulk.id);
    expect(await ownerTick).toEqual({ done: false, value: { type: "corpusRecomputed" } });
    expect(await memberTick).toEqual({ done: false, value: { type: "corpusRecomputed" } });
  } finally {
    audience.abort();
  }
  const context = run.mock.calls.slice(bulkMark).at(-1)?.[0];
  expect(context?.ownerId).toBeNull();
  expect(context?.everyOwnerRun).toBeDefined();
  expect(present(context).everyOwnerRun).not.toBeNull();
  expect(Object.isFrozen(context?.everyOwnerRun)).toBe(true);
  expect(present(context).userId).not.toBe(owner.userId);
  expect(await root.services.workloads.get({ caller: owner, id: bulk.id })).toMatchObject({
    ownerId: null,
    status: "succeeded",
    result: { scanned: 4, written: 4 },
  });
  expect(wire.requests).toEqual(beforeProvider);
  const scores = await root.db.select({ score: characterEmbeddings.hubScore }).from(characterEmbeddings);
  expect(scores.map((row) => row.score)).toEqual([1, 1, 1, 1]);
  const systemBulk = await root.services.workloads.start({ caller: null, funderUserId: null, mode: "bulk", ownerId: member.userId, input });
  const systemMark = run.mock.calls.length;
  await executeAdmitted(root, systemBulk.id);
  const systemCall = present(run.mock.calls.slice(systemMark).at(-1));
  expect(systemCall[0]).toMatchObject({ ownerId: null });
  expect(systemCall[0].everyOwnerRun).not.toBeNull();
  run.mockRestore();
});

test("exact estimates remain count-only and owner/mode admission refuses ordinary callers before effects", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const member = await root.requestPrincipalFor((await root.actor()).id);
  const adminId = (await root.actor()).id;
  await root.services.admin.setRole({ principal: owner, userId: adminId, role: "admin" });
  const admin = await root.requestPrincipalFor(adminId);
  await seedCorpusConnections(root, owner);
  const owned = await root.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({
      name: "Owned writing",
      handle: "owned-writing",
      description: "A real paragraph.",
    }),
  });
  await root.services.character.create({
    principal: member,
    input: createCharacterSchema.parse({
      name: "Foreign writing",
      handle: "foreign-writing",
      description: "Another private paragraph.",
    }),
  });
  await root.services.character.create({ principal: member, input: createCharacterSchema.parse({ name: "Name only", handle: "name-only", description: "" }) });
  await root.settleBackground();
  const ownerCaller = await root.internalCallerFor(owner.userId);
  const memberCaller = await root.internalCallerFor(member.userId);
  const adminCaller = await root.internalCallerFor(admin.userId);
  const input = { kind: "distill-characters", params: {} } satisfies StartWorkloadInput;
  const before = [...wire.requests];
  const beforeJobs = await root.db.select().from(workloads);
  expect(await ownerCaller.workloads.estimateModelCalls({ input, mode: "bulk" })).toEqual({ calls: 2, bound: "exact" });
  expect(await memberCaller.workloads.estimateModelCalls({ input, mode: "singular" })).toEqual({ calls: 1, bound: "exact" });
  await expect(memberCaller.workloads.estimateModelCalls({ input, mode: "bulk" })).toThrowTRPCError("FORBIDDEN");
  await expect(memberCaller.workloads.start({ input, mode: "bulk" })).toThrowTRPCError("FORBIDDEN");
  await expect(adminCaller.workloads.estimateModelCalls({ input, mode: "bulk" })).toThrowTRPCError("FORBIDDEN");
  await expect(adminCaller.workloads.start({ input, mode: "bulk" })).toThrowTRPCError("FORBIDDEN");
  expect(await root.db.select().from(workloads)).toEqual(beforeJobs);
  expect(await root.db.select().from(characterSummaries)).toEqual([]);
  expect(wire.requests).toEqual(before);

  const estimate = await ownerCaller.workloads.estimateModelCalls({ input, mode: "singular" });
  const ref = await root.services.workloads.start({ caller: owner, mode: "singular", ownerId: null, input });
  await executeAdmitted(root, ref.id);
  const job = await root.services.workloads.get({ caller: owner, id: ref.id });
  expect(job).toMatchObject({ ownerId: owner.userId, status: "succeeded", result: { scanned: estimate.calls, written: estimate.calls } });
  expect(await root.db.select({ id: characterSummaries.characterId }).from(characterSummaries)).toEqual([{ id: owned.id }]);
  expect(await root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: owner, id: ref.id })).toEqual(estimate);
  await expect(root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: member, id: ref.id })).rejects.toThrow(
    DomainNotFoundError,
  );

  const bulk = await root.services.workloads.start({ caller: owner, mode: "bulk", ownerId: owner.userId, input });
  expect(await root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: owner, id: bulk.id })).toEqual({
    calls: 2,
    bound: "exact",
  });
  expect(await root.services.workloads.get({ caller: admin, id: bulk.id })).toMatchObject({ ownerId: null, mode: "bulk" });
  await expect(root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: admin, id: bulk.id })).rejects.toBeInstanceOf(
    DomainNotFoundError,
  );
  await expect(root.services.workloads.retry({ caller: admin, id: bulk.id })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: member, id: bulk.id })).rejects.toThrow(
    DomainNotFoundError,
  );
});

test("an admitted owner binding funds the actual bulk distill independently of its synthetic actor", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  await seedCorpusConnections(root, owner);
  const card = await root.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({
      name: "Bulk funding subject",
      handle: "bulk-funding-subject",
      description: "A genuine authored paragraph.",
    }),
  });
  await root.settleBackground();
  const ref = await root.services.workloads.start({ caller: owner, mode: "bulk", ownerId: owner.userId, input: { kind: "distill-characters", params: {} } });
  const before = [...wire.requests];
  await executeAdmitted(root, ref.id);
  const job = await root.services.workloads.get({ caller: owner, id: ref.id });
  expect(job).toMatchObject({ ownerId: null, status: "succeeded", result: { scanned: 1, written: 1 } });
  expect(wire.requests.length).toBeGreaterThan(before.length);
  expect(
    await root.db
      .select()
      .from(characterSummaries)
      .where(inArray(characterSummaries.characterId, [card.id])),
  ).toMatchObject([{ characterId: card.id }]);
});

test("theme estimates use the same seeded clustering as real owned execution without writes or provider effects", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const connections = await seedCorpusConnections(root, owner);
  const recall = await seedRecallCorpus(root, {
    chatConnectionId: connections.text.id,
    embedConnectionId: connections.embed.id,
    summarizeConnectionId: connections.text.id,
  });
  const caller = await root.internalCallerFor(owner.userId);
  // A block of new messages completes at least one new digest block, wherever the corpus left the open one.
  for (let index = 0; index < DEFAULT_MEMORY_DEFAULTS.blockSize; index += 1) {
    await caller.chat.commitMessage({
      chatId: recall.chatId,
      timeZone: UTC_TIME_ZONE,
      content: `Another authored scene ${index}: the loom preserves a different witness.`,
    });
  }
  const memory = await root.services.workloads.start({
    caller: owner,
    mode: "singular",
    ownerId: owner.userId,
    input: { kind: "memory-backfill", params: {} },
  });
  await executeAdmitted(root, memory.id);
  const input = { kind: "compute-themes", params: { k: 1 } } satisfies StartWorkloadInput;
  const before = [...wire.requests];
  const prior = await root.db.select().from(themeClusters);
  const estimate = await caller.workloads.estimateModelCalls({ input, mode: "singular" });
  expect(estimate.calls).toBeGreaterThan(0);
  expect(await caller.workloads.estimateModelCalls({ input, mode: "bulk" })).toEqual(estimate);
  expect(await root.db.select().from(themeClusters)).toEqual(prior);
  expect(wire.requests).toEqual(before);
  const ref = await root.services.workloads.start({ caller: owner, mode: "singular", ownerId: owner.userId, input });
  await executeAdmitted(root, ref.id);
  const job = await root.services.workloads.get({ caller: owner, id: ref.id });
  expect(job.status).toBe("succeeded");
  const written = await root.db.select().from(themeClusters).where(eq(themeClusters.ownerId, owner.userId));
  expect(written.filter((row) => row.name !== null).length).toBe(estimate.calls);
  const bulk = await root.services.workloads.start({ caller: owner, mode: "bulk", ownerId: owner.userId, input });
  await executeAdmitted(root, bulk.id);
  expect(await root.services.workloads.get({ caller: owner, id: bulk.id })).toMatchObject({ status: "succeeded", funderUserId: owner.userId });
  const bulkWritten = await root.db.select().from(themeClusters).where(eq(themeClusters.ownerId, owner.userId));
  expect(bulkWritten.filter((row) => row.name !== null).length).toBe(estimate.calls);
});
