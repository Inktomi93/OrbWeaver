// @subject packages/server/src/domain/buddy/substrate/preset-intent.ts
// @subject packages/server/src/domain/buddy/persistence/settings.ts
// A familiar's turn asks its route with the params it sends (`familiarTurnAsk`): its carry rung and its reply cap go
// into the question before the door answers, so the window a round is fitted to is the route the round is sent on, and
// the cap the request sends is the one the door weighed.

import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { EdgeReply } from "../split-row.ts";
import { fieldOf, hatchOnReplayRow, hatchOnSplitRow, planEdge } from "../split-row.ts";

/** A reply long enough that only the large window holds it beside the next round's prompt: about 2,500 tokens. */
const LONG_REPLY_MARK = "The ledger of the pass";
const LONG_REPLY = `${LONG_REPLY_MARK} ${"names every ember the keepers carried and where each was set down, ".repeat(150)}`;

const onResponses = (text: string): EdgeReply => ({ on: "/responses", reply: { kind: "text", text } });

// The turn states its carry rung to the door, which sends it to Responses, the route that takes thinking back; the round
// is fitted to that route's window, so the earlier long reply rides. Red on an ask without the carry rung: the door ties
// the routes and answers chat completions, the round is fitted to its small window and drops the reply, while the send,
// which carries the rung, still goes out on Responses.
test("a familiar's carry rung moves its round's fit with it to the route that takes thinking back", async () => {
  using plan = finiteReplies<EdgeReply>("turn-ask-carry", [onResponses(LONG_REPLY), onResponses("Noted.")]);
  const edge = planEdge(plan);
  await using root = await createServerHarness({ providerFetch: edge.providerFetch, startJobs: false });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await hatchOnReplayRow(caller, ["propose"]);
  edge.arm();

  expect(await caller.buddy.chat({ text: "Tell me about the pass." })).toEqual({ reply: LONG_REPLY });
  expect(await caller.buddy.chat({ text: "Thanks." })).toEqual({ reply: "Noted." });

  expect(edge.sent.map(({ path }) => path)).toEqual(["/responses", "/responses"]);
  expect(JSON.stringify(present(edge.sent[1]).body)).toContain(LONG_REPLY_MARK);
});

// The cap is the reply share of the smallest session any offered route gives, never the share of the route the door
// picks: on the split row a tool round goes to Responses (32,000 tokens) but sends the cap of chat completions' 4,000,
// half of it, where a cap read off Responses would be 16,000. The send reads the cap off its ask, so an ask without the
// cap sends none.
test("a familiar's reply cap is the share of the smallest offered session, asked and sent as one value", async () => {
  using plan = finiteReplies<EdgeReply>("turn-ask-cap", [onResponses("Three connections.")]);
  const edge = planEdge(plan);
  await using root = await createServerHarness({ providerFetch: edge.providerFetch, startJobs: false });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await hatchOnSplitRow(caller, ["propose"]);
  edge.arm();

  expect(await caller.buddy.chat({ text: "What connections do I have?" })).toEqual({ reply: "Three connections." });

  expect(edge.sent.map(({ path }) => path)).toEqual(["/responses"]);
  expect(fieldOf(present(edge.sent[0]).body, "max_output_tokens")).toBe(2000);
});
