// @subject packages/server/src/domain/chat/engine/rerank-pick.ts
// A storage fault while the reranker pick resolves its role fails the turn; only a provider failure degrades the pick.
// The send and its chat resolve read the bindings before the round's own pick, so the fault opens in the auto chain:
// the bindings table is withheld while the send's reply is held, and the chain's next pick is the first read after it.

import type { ChatBusEvent } from "@orb/contracts/chat";
import type { RoutableTask } from "@orb/contracts/inference";
import { connectionBindings } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { withheldTable } from "@orb/testkit/node/composed";
import { getTableName } from "drizzle-orm";
import { send, smartRoom } from "./smart-picker.fixtures.ts";
import { B_CHAT_MODEL, saveSpeakerConnection, speakerInputs } from "./speaker-funding-physical.ts";

const CHAIN = { output: "per-speaker", policy: "smart", allowSelfResponses: true, autoMode: true, autoModeMaxTurns: 2, autoModeDelayMs: 0 } as const;
const RERANK_TASK = "rerank" satisfies RoutableTask;
const ARIA_FIRST = [
  { index: 0, ["relevance_score"]: 5 },
  { index: 1, ["relevance_score"]: 1 },
] as const;

test("a bindings read that faults during the chain's reranker pick fails the send: no fallback speaker answers", async () => {
  await using room = await smartRoom({ chat: ["Aria answers."], rerank: [...ARIA_FIRST], holdChat: true }, { group: CHAIN });
  await saveSpeakerConnection(room.h, room.peer.baseUrl, "rerank");
  const sending = send(room);
  const settled = Promise.allSettled([sending]);
  try {
    await room.peer.reached;
    await using fault = await withheldTable(room.h.root.db, connectionBindings);
    room.peer.release();
    // The failed statement is the reranker role's binding read, so the fault reached the pick and nothing else.
    await expect(sending).rejects.toMatchObject({
      params: expect.arrayContaining([RERANK_TASK]),
      cause: { message: `no such table: ${getTableName(connectionBindings)}` },
    });
    await fault.lift();

    const rows = (await room.h.root.services.chat.listMessages({ principal: room.h.owner, chatId: room.h.chatId })).messages;
    expect(rows.filter((m) => m.role === "assistant").map((m) => m.content)).toEqual(["Aria answers."]);
    expect(room.peer.requests.filter((request) => new URL(request.url).pathname === "/v1/rerank")).toHaveLength(1);
    expect(await speakerInputs(room.peer.requests, B_CHAT_MODEL)).toHaveLength(1);
    // The send's turn completed and the chain's beat opened its own slot, which the fault closed: the read failed at the
    // chain's pick, after the reply committed.
    const accepted = room.events.filter((event): event is Extract<ChatBusEvent, { type: "turnAccepted" }> => event.type === "turnAccepted");
    expect(accepted).toHaveLength(2);
    const [round, chainBeat] = accepted;
    expect(room.events.filter((event) => event.type === "turnCompleted" && event.turnId === round?.turnId)).toHaveLength(1);
    expect(room.events.filter((event) => event.type === "turnAborted" && event.turnId === chainBeat?.turnId)).toMatchObject([{ reason: "error" }]);
  } finally {
    room.peer.release();
    await settled;
  }
});
