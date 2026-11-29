// A buddy session's record lives exactly as long as the session and the buddy (D366, D362): deleting the session
// cascades its entries, deleting the buddy purges the rest, and another user's record stays. Storage-subject suite: a
// deleted session or buddy has no production read left to show its record is gone.
// @subject packages/server/src/domain/buddy/persistence/loop.ts
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/db/src/buddy/schema.ts

import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { buddyLoopEntries } from "@orb/db/buddy-schema";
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

test("a session's record goes with its session, the buddy's with the buddy, and another user's stays", async () => {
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
  await using root = await createServerHarness({ buddyDb: held.db, providerFetch: provider.execute });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const buddyWithSession = async (): Promise<{
    readonly principal: Principal;
    readonly caller: Awaited<ReturnType<typeof root.internalCallerFor>>;
    readonly sessionId: BuddyBranchId;
  }> => {
    const member = await root.actor();
    const principal = await root.principalFor(member.id);
    const caller = await root.internalCallerFor(member.id);
    await caller.buddy.hatch();
    const connection = await root.services.connection.create({
      principal,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
        features: { detectServer: false },
      },
    });
    await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    const sessionId = (await caller.buddy.startSession({ name: "record" })).id;
    await root.services.buddy.send({ principal, sessionId, text: "Hello." });
    return { principal, caller, sessionId };
  };
  const mine = await buddyWithSession();
  const second = await mine.caller.buddy.startSession({ name: "second" });
  await root.services.buddy.send({ principal: mine.principal, sessionId: second.id, text: "Again." });
  const theirs = await buddyWithSession();
  const entriesOf = async (branchId: BuddyBranchId): Promise<number> =>
    (await held.db.select({ seq: buddyLoopEntries.seq }).from(buddyLoopEntries).where(eq(buddyLoopEntries.branchId, branchId))).length;
  expect([await entriesOf(mine.sessionId), await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([2, 2, 2]);

  await mine.caller.buddy.deleteSession({ sessionId: mine.sessionId });
  expect([await entriesOf(mine.sessionId), await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([0, 2, 2]);
  await mine.caller.buddy.delete();
  expect([await entriesOf(second.id), await entriesOf(theirs.sessionId)]).toStrictEqual([0, 2]);
});
