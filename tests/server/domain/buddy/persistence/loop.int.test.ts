// A buddy session's record and builds live exactly as long as the session and the buddy (D366, D362): deleting the
// session cascades its entries and builds, deleting the buddy purges the rest, and another user's stay. Storage-subject
// suite: a deleted session or buddy has no production read left to show its rows are gone.
// @subject packages/server/src/domain/buddy/persistence/loop.ts
// @subject packages/server/src/domain/buddy/persistence/builds.ts
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/db/src/buddy/schema.ts

import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { buddyBuilds, buddyLoopEntries } from "@orb/db/buddy-schema";
import type { BuddyBranchId } from "@orb/kit/ids";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "../verbs/build-run.ts";

test("a session's record and builds go with its session, the buddy's with the buddy, and another user's stay", async () => {
  using replies = finiteReplies(
    "record",
    [1, 2, 3].map((n) => ({ text: `Reply ${String(n)}.`, toolCalls: [] })),
  );
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const buddyWithSession = async (): Promise<{
    readonly principal: Principal;
    readonly caller: Awaited<ReturnType<typeof root.internalCallerFor>>;
    readonly sessionId: BuddyBranchId;
  }> => {
    const member = await root.actor();
    const principal = await root.principalFor(member.id);
    const caller = await root.internalCallerFor(member.id);
    await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
    const connection = await root.services.connection.create({
      principal,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
        server: { detectServer: false },
      },
    });
    await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    const sessionId = (await caller.buddy.startSession({ name: "record" })).id;
    builtResult(await runBuild(root, principal, { sessionId, text: "Hello." }));
    return { principal, caller, sessionId };
  };
  const mine = await buddyWithSession();
  const second = await mine.caller.buddy.startSession({ name: "second" });
  builtResult(await runBuild(root, mine.principal, { sessionId: second.id, text: "Again." }));
  const theirs = await buddyWithSession();
  const buildsOf = async (branchId: BuddyBranchId): Promise<number> =>
    (await held.db.select({ id: buddyBuilds.workloadId }).from(buddyBuilds).where(eq(buddyBuilds.branchId, branchId))).length;
  const entriesOf = async (branchId: BuddyBranchId): Promise<number> =>
    (await held.db.select({ seq: buddyLoopEntries.seq }).from(buddyLoopEntries).where(eq(buddyLoopEntries.branchId, branchId))).length;
  expect([await entriesOf(mine.sessionId), await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([2, 2, 2]);
  expect([await buildsOf(mine.sessionId), await buildsOf(second.id), await buildsOf(theirs.sessionId)]).toStrictEqual([1, 1, 1]);

  await mine.caller.buddy.deleteSession({ sessionId: mine.sessionId });
  expect([await entriesOf(mine.sessionId), await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([0, 2, 2]);
  expect([await buildsOf(mine.sessionId), await buildsOf(second.id), await buildsOf(theirs.sessionId)]).toStrictEqual([0, 1, 1]);
  await mine.caller.buddy.delete();
  expect([await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([0, 2]);
  expect([await buildsOf(second.id), await buildsOf(theirs.sessionId)]).toStrictEqual([0, 1]);
});
