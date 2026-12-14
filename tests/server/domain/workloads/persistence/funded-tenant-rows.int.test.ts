// Admitted funding read across all tenants' rows: distill, memory and refinery jobs store character_summaries,
// digest, segment and embedding_calls rows only for the admitted owner and never borrow another binding.
// @subject packages/server/src/domain/workloads/verbs/start.ts
// @subject packages/server/src/domain/workloads/verbs/retry.ts
// @subject packages/server/src/domain/workloads/verbs/estimate-model-calls.ts
// @subject packages/server/src/domain/workloads/engine/schedule-tick.ts
// @subject packages/server/src/domain/workloads/engine/runner.ts
// @subject packages/server/src/domain/workloads/persistence/queries.ts
// @subject packages/server/src/domain/discovery/workload-contributions.ts
// @subject packages/server/src/domain/refinery/workload-contributions.ts
// @subject packages/server/src/domain/chat/memory/generate/segments.ts
// @subject packages/server/src/domain/chat/memory/backfill/backfill.ts
// @subject packages/server/src/domain/chat/workload-contributions.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { characterSummaries, characters, chatDigests, chatSegments, embeddingCalls, embedGenerations } from "@orb/db";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_EMBEDDING_VECTOR, createServerHarness, freshDb, SECRET_BOX_TEST_KEY, seedRecallRoom } from "@orb/testkit/node/composed";
import { and, eq, inArray } from "drizzle-orm";
import { WORKLOAD_UNFUNDED } from "#contracts/workloads/admission.ts";
import type { HostedFundingRoom } from "../funding.fixtures.ts";
import { card, DISTILL, executeAdmitted, fundedOwner, physicalWire } from "../funding.fixtures.ts";

test("restart and a different retry caller preserve admitted funding and owned enumeration", async () => {
  using fresh = await freshDb();
  const db = fresh.db;
  await using lifetime = new AsyncDisposableStack();
  const wire = physicalWire();
  const root = lifetime.use(await createServerHarness({ db, providerFetch: wire.execute }));
  const owner = await root.requestPrincipalFor(root.ownerId);
  const member = await root.requestPrincipalFor((await root.actor()).id);
  await fundedOwner(root, owner);
  await fundedOwner(root, member);
  const ownCard = await card(root, member);
  await card(root, owner);
  await root.settleBackground();
  const ref = await root.services.workloads.start({ caller: member, ownerId: null, mode: "singular", input: DISTILL });
  await root[Symbol.asyncDispose]();
  await using resumed = await createServerHarness({ db, ownerId: owner.userId, clock: root.clock, ids: root.ids, providerFetch: wire.execute });
  const before = wire.funders.length;
  expect(await resumed.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: owner, id: ref.id })).toEqual({
    calls: 1,
    bound: "exact",
  });
  expect(wire.funders).toHaveLength(before);
  await executeAdmitted(resumed, ref.id);
  const retry = await resumed.services.workloads.retry({ caller: owner, id: ref.id });
  expect(await resumed.services.workloads.get({ caller: owner, id: retry.id })).toMatchObject({ ownerId: member.userId, funderUserId: member.userId });
  await executeAdmitted(resumed, retry.id);
  expect(wire.funders.slice(before)).toEqual([member.userId, member.userId]);
  expect(await db.select({ id: characterSummaries.characterId }).from(characterSummaries)).toEqual([{ id: ownCard.id }]);
});

test("owned distill delivers only admitted tenant bytes to the real provider boundary", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const member = await root.requestPrincipalFor((await root.actor()).id);
  await fundedOwner(root, member);
  const allowedText = "The authorized tenant repairs the orbital loom.";
  const foreignText = "The excluded tenant guards an unrelated private ledger.";
  const allowed = await root.services.character.create({
    principal: member,
    input: createCharacterSchema.parse({ name: "Allowed", handle: "allowed", description: allowedText }),
  });
  await root.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ name: "Excluded", handle: "excluded", description: foreignText }),
  });
  await root.settleBackground();
  const before = wire.bodies.length;
  const ref = await root.services.workloads.start({ caller: member, ownerId: null, mode: "singular", input: DISTILL });
  await executeAdmitted(root, ref.id);
  const delivered = wire.bodies.slice(before).join("\n");
  expect(delivered).toContain(allowedText);
  expect(delivered).not.toContain(foreignText);
  expect(await root.db.select({ id: characterSummaries.characterId }).from(characterSummaries)).toEqual([{ id: allowed.id }]);
});

test("unfunded system paid jobs and their retries never borrow the saved owner binding", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute, secretBoxKey: SECRET_BOX_TEST_KEY });
  const owner = await root.requestPrincipalFor(root.ownerId);
  await fundedOwner(root, owner);
  const subject = await card(root, owner);
  await root.settleBackground();
  const ref = await root.services.workloads.start({ caller: null, funderUserId: null, ownerId: owner.userId, mode: "bulk", input: DISTILL });
  const before = [...wire.requests];
  await expect(root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: owner, id: ref.id })).rejects.toMatchObject({
    code: WORKLOAD_UNFUNDED,
  });
  await executeAdmitted(root, ref.id);
  expect(await root.services.workloads.get({ caller: owner, id: ref.id })).toMatchObject({ status: "failed", funderUserId: null });
  const retry = await root.services.workloads.retry({ caller: owner, id: ref.id });
  await executeAdmitted(root, retry.id);
  expect(await root.services.workloads.get({ caller: owner, id: retry.id })).toMatchObject({ status: "failed", funderUserId: null, ownerId: null });
  expect(wire.requests).toEqual(before);
  expect(await root.db.select().from(characterSummaries)).toEqual([]);
  const admitted = await root.services.workloads.start({ caller: owner, ownerId: owner.userId, mode: "bulk", input: DISTILL });
  const fundersBefore = wire.funders.length;
  await executeAdmitted(root, admitted.id);
  expect(new Set(wire.funders.slice(fundersBefore))).toEqual(new Set([owner.userId]));
  expect(await root.db.select({ id: characterSummaries.characterId }).from(characterSummaries)).toEqual([{ id: subject.id }]);
});

test("bulk memory uses admitted Utility funding but each room host's encoder window and accounting", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  await fundedOwner(root, owner);
  await root.services.connection.setBinding({ principal: owner, task: "embed", connectionId: null });
  const ownerCaller = await root.internalCallerFor(owner.userId);
  // A block of four behind a two-message protect zone: six commits give each room a digest block, and four more a second.
  await ownerCaller.settings.updateAppSettings({ partial: { memoryDefaults: { mode: "mixB", maxTier: 0, blockSize: 4, verbatimWindow: 2 } } });
  const hosts = [await root.requestPrincipalFor((await root.actor()).id), await root.requestPrincipalFor((await root.actor()).id)];
  const rooms: HostedFundingRoom[] = [];
  for (const [index, host] of hosts.entries()) {
    const connections = await fundedOwner(root, host);
    await root.services.connection.update({
      principal: host,
      connectionId: connections.embed.id,
      patch: { declared: { ...connections.embed.declared, embedding: { dims: CORPUS_EMBEDDING_VECTOR.length, maxInputTokens: index === 0 ? 256 : 8192 } } },
    });
    const caller = await root.internalCallerFor(host.userId);
    await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
    const chatId = await seedRecallRoom(caller);
    rooms.push({ chatId, host, connectionId: connections.embed.id });
    for (let seq = 0; seq < 6; seq += 1) {
      await caller.chat.commitMessage({
        chatId,
        timeZone: UTC_TIME_ZONE,
        content: `Hosted scene ${seq}: ${"The traveller repairs the orbital loom and preserves each witness. ".repeat(16)}`,
      });
    }
  }
  await root.settleBackground();
  const before = wire.funders.length;
  const ref = await root.services.workloads.start({ caller: owner, ownerId: owner.userId, mode: "bulk", input: { kind: "memory-backfill", params: {} } });
  await executeAdmitted(root, ref.id);
  const job = await root.services.workloads.get({ caller: owner, id: ref.id });
  expect(job).toMatchObject({ status: "succeeded", funderUserId: owner.userId });
  const utilityFunders = wire.funders.slice(before);
  expect(utilityFunders.length).toBeGreaterThan(0);
  expect(new Set(utilityFunders)).toEqual(new Set([owner.userId]));
  const generationOwners = new Map((await root.db.select().from(embedGenerations)).map((generation) => [generation.id, generation.ownerId]));
  const chunkCounts: number[] = [];
  for (const room of rooms) {
    const segments = await root.db.select().from(chatSegments).where(eq(chatSegments.chatId, room.chatId));
    const digests = await root.db.select().from(chatDigests).where(eq(chatDigests.chatId, room.chatId));
    expect(segments.length).toBeGreaterThan(0);
    expect(digests.length).toBeGreaterThan(0);
    expect(new Set([...segments, ...digests].map((row) => generationOwners.get(row.generationId)))).toEqual(new Set([room.host.userId]));
    chunkCounts.push(segments.length);
    const accounting = await root.db
      .select()
      .from(embeddingCalls)
      .where(and(eq(embeddingCalls.connectionId, room.connectionId), eq(embeddingCalls.ownerId, room.host.userId)));
    expect(accounting.length).toBeGreaterThan(0);
  }
  expect(chunkCounts[0]).toBeGreaterThan(chunkCounts[1] ?? 0);
  expect(await root.db.select().from(embeddingCalls).where(eq(embeddingCalls.ownerId, owner.userId))).toEqual([]);
  const storedDigests = await root.db
    .select()
    .from(chatDigests)
    .where(
      inArray(
        chatDigests.chatId,
        rooms.map((room) => room.chatId),
      ),
    );
  const beforeSegmentsOnly = wire.funders.length;
  const segmentsOnly = await root.services.workloads.start({
    caller: null,
    funderUserId: null,
    ownerId: null,
    mode: "bulk",
    input: { kind: "memory-backfill", params: { segmentsOnly: true } },
  });
  await executeAdmitted(root, segmentsOnly.id);
  expect(await root.services.workloads.get({ caller: owner, id: segmentsOnly.id })).toMatchObject({ status: "succeeded", funderUserId: null });
  expect(wire.funders).toHaveLength(beforeSegmentsOnly);
  expect(
    await root.db
      .select()
      .from(chatDigests)
      .where(
        inArray(
          chatDigests.chatId,
          rooms.map((room) => room.chatId),
        ),
      ),
  ).toEqual(storedDigests);
  const firstRoom = rooms[0];
  if (firstRoom === undefined) {
    throw new Error("hosted memory corpus has no room");
  }
  const caller = await root.internalCallerFor(firstRoom.host.userId);
  for (let seq = 0; seq < 4; seq += 1) {
    await caller.chat.commitMessage({
      chatId: firstRoom.chatId,
      timeZone: UTC_TIME_ZONE,
      content: `Another witnessed scene ${seq}: the ledger preserves a new fact.`,
    });
  }
  await root.services.connection.setBinding({ principal: owner, task: "summarize", connectionId: null });
  const owned = await root.services.workloads.start({
    caller: firstRoom.host,
    ownerId: firstRoom.host.userId,
    mode: "singular",
    input: { kind: "memory-backfill", params: {} },
  });
  const quote = await root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: owner, id: owned.id });
  expect(quote.calls).toBeGreaterThan(0);
  expect(await root.services.workloads.estimateRetryModelCalls({ signal: new AbortController().signal, caller: firstRoom.host, id: owned.id })).toEqual(quote);
  const beforeAutomatic = wire.funders.length;
  root.app.detachEmbedReindex(null);
  await root.settleBackground();
  const automatic = (await root.services.workloads.list({ caller: owner, kind: "memory-backfill" }))[0];
  if (automatic === undefined) {
    throw new Error("automatic reindex admitted no memory work");
  }
  expect(automatic).toMatchObject({ ownerId: null, funderUserId: null, params: { segmentsOnly: true, embedderChanged: true } });
  await executeAdmitted(root, automatic.id);
  expect(await root.services.workloads.get({ caller: owner, id: automatic.id })).toMatchObject({ status: "succeeded" });
  expect(wire.funders).toHaveLength(beforeAutomatic);
});

test("a bulk refinery score spends the admitted funder and stamps each target without editing authored content", async () => {
  const wire = physicalWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const member = await root.requestPrincipalFor((await root.actor()).id);
  await fundedOwner(root, owner);
  await fundedOwner(root, member);
  const subjects = [await card(root, owner), await card(root, member)];
  await root.settleBackground();
  const before = wire.funders.length;
  const ref = await root.services.workloads.start({ caller: owner, ownerId: owner.userId, mode: "bulk", input: { kind: "refine-score-sweep", params: {} } });
  await executeAdmitted(root, ref.id);
  expect(await root.services.workloads.get({ caller: owner, id: ref.id })).toMatchObject({ status: "succeeded", result: { scanned: 2, scored: 2, failed: 0 } });
  expect(wire.funders.slice(before)).toEqual([owner.userId, owner.userId]);
  const stored = await root.db
    .select()
    .from(characters)
    .where(
      inArray(
        characters.id,
        subjects.map((subject) => subject.id),
      ),
    );
  expect(stored.map((row) => row.refinery?.score)).toEqual([7, 7]);
  expect(new Set(stored.map((row) => row.description))).toEqual(new Set(["An authored paragraph about a traveller repairing the orbital loom."]));
});
