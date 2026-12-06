// A kept stopped swipe whose commit landed carries its cut call's estimated leg; when the read of the committed view
// fails after that, the turn ends on the failure but records no second copy of the cut call as a stray observation.
// Production entry: `chat.swipe` on a composed chat root over a database whose client fails the one view read that
// follows the swipe's commit batch. Layer: storage-subject integration. Red: a keep path that records the cut call on
// every commit failure, including one after the commit landed.
// @subject packages/server/src/domain/chat/engine/engine.ts

import type { TurnAbortReason } from "@orb/contracts/chat";
import type { DbClient, DbClientWrap, DbStatement } from "@orb/db";
import { chatGenerationObservations } from "@orb/db";
import type { MessageId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { freshDb, readRoomCanon } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { coreFrame, coreHttpRoom, corePartialReply, coreProse } from "../engine/core-physical.ts";

const FIRST = "The door holds.";
const KEPT = "The lantern gutters as the door";
const USER_STOP = "user" satisfies TurnAbortReason;
// The reply's commit batch writes its variant; the committed view is read back by the slot it joins.
const COMMIT_BATCH = /^insert into "message_variants"/u;
const VIEW_READ = /^select .* from "messages" inner join "message_variants"/u;

const sqlOf = (statement: DbStatement | string): string => (typeof statement === "string" ? statement : statement.sql);

/** A client that, once armed, fails the first committed-view read issued after a batch that wrote a variant. */
function failViewAfterCommit(): { readonly wrap: DbClientWrap; readonly arm: () => void; readonly failed: () => boolean } {
  let state: "idle" | "armed" | "committed" | "failed" = "idle";
  const wrap: DbClientWrap = (client): DbClient => ({
    get closed(): boolean {
      return client.closed;
    },
    execute: async (statement) => {
      if (state === "committed" && VIEW_READ.test(sqlOf(statement))) {
        state = "failed";
        throw new Error("the committed view could not be read");
      }
      return await client.execute(statement);
    },
    batch: async (statements) => {
      const results = await client.batch(statements);
      if (state === "armed" && statements.some((statement) => COMMIT_BATCH.test(sqlOf(statement)))) {
        state = "committed";
      }
      return results;
    },
    migrate: (statements) => client.migrate(statements),
    close: () => client.close(),
  });
  return {
    wrap,
    arm: (): void => {
      state = "armed";
    },
    failed: () => state === "failed",
  };
}

/** Swipe the reply, wait until the kept text reached the bus, arm the fault, then press Stop; return how the swipe settled. */
async function stopSwipeOnceStreamed(h: ChatRoot, messageId: MessageId, arm: () => void): Promise<PromiseSettledResult<unknown>> {
  const seen = Promise.withResolvers<void>();
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === h.chatId && event.type === "delta" && event.delta.kind === "text" && event.delta.text.includes(KEPT)) {
        seen.resolve();
      }
    }),
  );
  const running = h.root.services.chat.swipe({ principal: h.owner, chatId: h.chatId, messageId });
  const settled = Promise.allSettled([running]);
  await seen.promise;
  arm();
  await h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId });
  const [outcome] = await settled;
  await h.root.settleBackground();
  if (outcome === undefined) {
    throw new Error("the swipe did not settle");
  }
  return outcome;
}

test("a kept reply whose committed view cannot be read records its cut call once, on the reply", async () => {
  const fault = failViewAfterCommit();
  using held = await freshDb(fault.wrap);
  const partial = corePartialReply([coreFrame({ choices: [{ delta: { content: KEPT } }] })]);
  await using h = await coreHttpRoom([(): Response => coreProse(FIRST), partial.respond], { server: { db: held.db } });
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Tell me what you see." });
  const reply = present(sent.messages.findLast(({ role }) => role === "assistant"));
  await h.root.settleBackground();

  const outcome = await stopSwipeOnceStreamed(h, reply.id, fault.arm);
  await partial.closed;

  // The fault fired where it was planted: after the commit, on the view read, and the swipe failed on it.
  expect(fault.failed()).toBe(true);
  expect(outcome.status).toBe("rejected");
  const kept = (await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant");
  expect(kept).toMatchObject({ content: KEPT, terminalReason: USER_STOP, tokenProvenance: "estimated" });
  expect(kept?.tokensOut).toBeGreaterThan(0);
  // The cut call's spend lives on the committed reply alone; no stray observation counts it a second time.
  expect(await h.root.db.select().from(chatGenerationObservations).where(eq(chatGenerationObservations.chatId, h.chatId))).toEqual([]);
});
