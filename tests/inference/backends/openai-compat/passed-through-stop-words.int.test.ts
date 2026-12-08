// @subject packages/inference/src/contract/chat.ts
// A router that passes a Claude model's own stop word through its chat route (LiteRouter answers `end_turn`) gets that
// word read as the reason it names, not as an unknown stop; the raw word still rides `stopReason`.

import { LITEROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { driveChat } from "../../conformance/runtime.fixtures.ts";

const ROUTE = { wire: "openai-compat", api: "chat-completions" } as const;
const TURN = { deltas: ["ok"], tokensIn: 10, tokensOut: 5 } as const;

test.for([
  { stop: "end_turn", finishReason: "stop" },
  { stop: "max_tokens", finishReason: "length" },
  // The control: a word no wire defines stays an unknown stop.
  { stop: "sideways", finishReason: "other" },
] as const)("a LiteRouter chat turn that ends $stop records $finishReason", async ({ stop, finishReason }) => {
  const { turn } = await driveChat(ROUTE, { providerId: LITEROUTER_PROVIDER_ID, model: "claude-sonnet-5-5", script: { ...TURN, stop } });
  expect({ finishReason: turn.finishReason, stopReason: turn.stopReason }).toEqual({ finishReason, stopReason: stop });
});
