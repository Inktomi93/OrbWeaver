// @subject packages/server/src/domain/buddy/verbs/chat.ts
// A Den chat turn sizes each round on the route that round is sent on. On a row whose own server answers chat completions
// without tools in a small window and Responses with them in a large one, the turn's tool rounds go to Responses and its
// last round, which offers no tools, goes to chat completions. That round's history is cut to the small route's window,
// so the request is not one the provider refuses as past it.

import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { BUDDY_ROUNDS_MAX } from "#server/domain/buddy/contract/loop.ts";
import type { EdgeReply } from "../split-row.ts";
import { hatchOnSplitRow, planEdge } from "../split-row.ts";

const USAGE = { promptTokens: 100, completionTokens: 10 };
const FINAL_REPLY = "Three connections, all well.";
const MESSAGE = "What connections do I have?";
/** What a trimmed tool result reads as in a copy. */
const TRIMMED_MARK = "trimmed from this copy";

const toolRound = (): EdgeReply => ({ on: "/responses", reply: { kind: "tool-call", name: "connections", arguments: "{}" } });

// Red on a read of the tool route's window: the last round, sent on chat completions, keeps every tool result whole, as
// the large window would hold them.
test("a chat turn's last round is cut to the window of the route it is sent on, its tool rounds to the route that carries them", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The model calls a tool every round it is offered tools, then answers on the last round, which offers none.
  using plan = finiteReplies<EdgeReply>("chat-route-window", [
    ...Array.from({ length: BUDDY_ROUNDS_MAX - 1 }, toolRound),
    { on: "/chat/completions", reply: { text: FINAL_REPLY, toolCalls: [], usage: USAGE } },
  ]);
  const edge = planEdge(plan);
  await using root = await createServerHarness({ providerFetch: edge.providerFetch, startJobs: false });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  // `propose` is the grant the chat area's `connections` tool reads the catalog under.
  await hatchOnSplitRow(caller, ["propose"]);
  edge.arm();

  expect(await caller.buddy.chat({ text: MESSAGE })).toEqual({ reply: FINAL_REPLY });

  // Every round that offers tools goes to Responses; the one that offers none goes to chat completions.
  expect(edge.sent.map(({ path }) => path)).toEqual([...Array.from({ length: BUDDY_ROUNDS_MAX - 1 }, () => "/responses"), "/chat/completions"]);
  // The tool route's window holds the whole record, so its last round sends every earlier tool result as it was stored.
  expect(JSON.stringify(present(edge.sent[BUDDY_ROUNDS_MAX - 2]).body)).not.toContain(TRIMMED_MARK);
  // The small route's window cannot, so the last round's copy trims the earlier results, as the loop trims past half a window.
  expect(JSON.stringify(present(edge.sent[BUDDY_ROUNDS_MAX - 1]).body)).toContain(TRIMMED_MARK);
});
