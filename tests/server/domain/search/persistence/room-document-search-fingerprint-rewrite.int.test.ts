// A room's document search scans every present member's chunks, each under that member's own generation row, and matches
// them to the searcher's encoder by fingerprint. A library stored before the identity narrowed carries the old fingerprint
// until its own owner resolves; when one side's resolve rewrites it first, the other's documents must still match, in
// either order. Production entry: `search.documents` on the composed root over a room scope; the rewrite is
// `embeddings.resolveGeneration`, the call every index run and sweep makes. Layer: storage-subject integration.
// @subject packages/server/src/domain/search/persistence/nearest.ts
// @subject packages/server/src/domain/search/verbs/documents.ts

import { ownFunderOf } from "@orb/contracts/identity";
import { embedGenerations } from "@orb/db";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedChatInvite,
  seedCorpusActors,
  seedRecallRoom,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

// The fingerprint the corpus embedder's generation was stored with by the code before the identity narrowed, read off the
// generation row that code wrote for the corpus connections, never derived from the code under test.
const STORED_BEFORE_NARROWING = "e2e54a81f33a797e355228d19a2950bdbeadc28e3db53535e8b50173b3a88840";
const SEARCH_K = 10;

const ORDERS = [{ rewrites: "host" }, { rewrites: "member" }] as const;

test.for(ORDERS)(
  "a room's document search still finds a member's library when only the $rewrites's generation was rewritten to the narrowed fingerprint",
  { tags: ["slow"] },
  async ({ rewrites }) => {
    const provider = createCorpusProviderExecution({
      modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
      embedding: CORPUS_EMBEDDING_VECTOR,
      chatText: "A completed corpus response.",
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      images: [],
    });
    // The case runs each admitted sweep itself, so it finishes when the sweep does and not when a clock tick finds it done.
    await using root = await createServerHarness({ providerFetch: provider.execute, startJobs: false });
    const { owner: host, secondUserId } = await seedCorpusActors(root);
    const member = await root.requestPrincipalFor(secondUserId);
    const hostCaller = await root.internalCallerFor(host.userId);
    const memberCaller = await root.internalCallerFor(member.userId);
    const chatId = await seedRecallRoom(hostCaller);
    const invite = await seedChatInvite(root, { principal: host, chatId, input: { invitedHandle: member.handle } });
    await root.services.chat.acceptInvite({ principal: member, inviteId: invite.inviteId });
    const hostDocument = await root.services.databank.createFromText({
      signal: new AbortController().signal,
      principal: host,
      name: "host-attached.txt",
      text: "Host attached marker.",
      funder: ownFunderOf(host),
    });
    const memberDocument = await root.services.databank.createFromText({
      signal: new AbortController().signal,
      principal: member,
      name: "member-global.txt",
      text: "Member global marker.",
      funder: ownFunderOf(member),
    });
    await root.services.databank.attachToChat({ principal: host, chatId, documentId: hostDocument.document.id });
    await root.services.databank.attachGlobal({ principal: member, documentId: memberDocument.document.id });
    for (const produced of [hostDocument, memberDocument]) {
      const ingested = await root.app.databankIngest.ingestDocument({ documentId: produced.document.id, signal: new AbortController().signal });
      expect(ingested.chunksUpserted).toBeGreaterThan(0);
    }
    await root.settleBackground();
    // Each owner's space completes through that owner's own sweeps; the memory sweep refuses an owner with Memory off or nothing to fold.
    await hostCaller.settings.updateAppSettings({ partial: { memoryDefaults: { mode: "mixB", blockSize: 2, verbatimWindow: 0, maxTier: 0 } } });
    const memberRoom = await seedRecallRoom(memberCaller);
    for (const [actor, room] of [
      [hostCaller, chatId],
      [memberCaller, memberRoom],
    ] as const) {
      await actor.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
      await actor.chat.commitMessage({ chatId: room, timeZone: UTC_TIME_ZONE, content: "The first recorded scope witness." });
      await actor.chat.commitMessage({ chatId: room, timeZone: UTC_TIME_ZONE, content: "The second recorded scope witness." });
    }
    const sweeps: Awaited<ReturnType<typeof hostCaller.workloads.start>>[] = [];
    for (const actor of [hostCaller, memberCaller]) {
      sweeps.push(
        await actor.workloads.start({ input: { kind: "index", params: { source: "text" } }, mode: "singular" }),
        await actor.workloads.start({ input: { kind: "memory-backfill", params: {} }, mode: "singular" }),
        await actor.workloads.start({ input: { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } }, mode: "singular" }),
      );
    }
    const runAdmitted = root.runAdmittedWorkload;
    if (runAdmitted === undefined) {
      throw new Error("the harness owns workload execution only with startJobs: false");
    }
    for (const sweep of sweeps) {
      await runAdmitted(sweep.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
    }
    const finished = (await hostCaller.workloads.list()).filter((job) => sweeps.some((sweep) => sweep.id === job.id));
    expect(finished.map((job) => job.status)).toEqual(sweeps.map(() => "succeeded"));

    const fingerprintOf = async (ownerId: typeof host.userId): Promise<readonly string[]> =>
      (await root.db.select({ fingerprint: embedGenerations.fingerprint }).from(embedGenerations).where(eq(embedGenerations.ownerId, ownerId))).map(
        (row) => row.fingerprint,
      );
    const retrieved = async (): Promise<string[]> =>
      (
        await root.services.search.documents({
          signal: new AbortController().signal,
          ownerId: ownFunderOf(host),
          scope: { chatId },
          queryText: "room document markers",
          k: SEARCH_K,
        })
      )
        .map((hit) => hit.documentId)
        .toSorted();
    const both = [hostDocument.document.id, memberDocument.document.id].toSorted();

    // The two owners run one encoder, so their generations share a narrowed fingerprint, and both libraries answer the room.
    const [narrowed] = await fingerprintOf(host.userId);
    expect(await fingerprintOf(member.userId)).toEqual([narrowed]);
    expect(narrowed).not.toBe(STORED_BEFORE_NARROWING);
    expect(await retrieved()).toEqual(both);

    // Both libraries as the old code left them, then one owner's resolve rewrites its own and only its own.
    await root.db.update(embedGenerations).set({ fingerprint: STORED_BEFORE_NARROWING }).where(eq(embedGenerations.ownerId, host.userId));
    await root.db.update(embedGenerations).set({ fingerprint: STORED_BEFORE_NARROWING }).where(eq(embedGenerations.ownerId, member.userId));
    expect(await retrieved()).toEqual(both);
    const rewriter = rewrites === "host" ? host : member;
    const untouched = rewrites === "host" ? member : host;
    await root.app.embeddings.resolveGeneration(ownFunderOf(rewriter), "embed");
    expect(await fingerprintOf(rewriter.userId)).toEqual([narrowed]);
    expect(await fingerprintOf(untouched.userId)).toEqual([STORED_BEFORE_NARROWING]);

    expect(await retrieved()).toEqual(both);
  },
);
