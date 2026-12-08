// A reply on a route whose model takes its plain thinking back stores that thinking as one plain part on the variant, and a
// reply that streamed none stores no part at all: the column holds nothing replayable, never an empty part.
// @subject packages/inference/src/contract/chat.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
import { PLAIN_REASONING_PROVENANCE } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { messageVariants } from "@orb/db";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const KIMI = "moonshotai/kimi-k3";
const THOUGHT = "The keeper asked after the ledger; it was kept at dawn.";
const ANSWER = "The ledger is kept.";

// The live list row for Kimi K3 on NanoGPT, trimmed to the fields its reader keeps.
const KIMI_ON_NANOGPT = {
  id: KIMI,
  object: "model",
  name: "Kimi K3",
  ["context_length"]: 1_048_576,
  ["max_output_tokens"]: null,
  capabilities: { vision: false, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: true },
  ["reasoning_efforts"]: ["low", "high", "max"],
};

/** A chat-completions stream: `delta` frames, then the terminal frame with its reason and usage. */
function sse(deltas: readonly Readonly<Record<string, unknown>>[]): Response {
  const frame = (choice: Readonly<Record<string, unknown>>, usage?: Readonly<Record<string, number>>): string =>
    `data: ${JSON.stringify({ id: "gen-router", object: "chat.completion.chunk", created: 1, model: "m", choices: [choice], ...(usage === undefined ? {} : { usage }) })}\n\n`;
  const body = [
    ...deltas.map((delta) => frame({ index: 0, delta, ["finish_reason"]: null })),
    frame({ index: 0, delta: {}, ["finish_reason"]: "stop" }, { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 }),
    "data: [DONE]\n\n",
  ].join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** The `reasoning_parts` the one reply's assistant variant holds, after a turn whose stream sent `deltas` on NanoGPT. */
async function storedPartsAfter(deltas: readonly Readonly<Record<string, unknown>>[]): Promise<unknown> {
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "high", carryReasoning: "conversation" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        const { pathname } = new URL(request.url);
        return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? [KIMI_ON_NANOGPT] : [] }));
      }
      return Promise.resolve(sse(deltas));
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: NANOGPT, key: "controlled-vendor-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: NANOGPT,
    credentialId: credential.id,
    baseUrl: null,
    model: KIMI,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);
  const variants = await h.root.db.select().from(messageVariants).all();
  const answered = variants.filter((variant) => variant.content === ANSWER);
  expect(answered).toHaveLength(1);
  return answered[0]?.reasoningParts;
}

test("a reply that streamed thinking stores it as one plain part", { tags: ["slow"] }, async () => {
  expect(await storedPartsAfter([{ role: "assistant", ["reasoning_content"]: THOUGHT }, { content: ANSWER }])).toEqual([
    { type: "reasoning", text: THOUGHT, provenance: PLAIN_REASONING_PROVENANCE },
  ]);
});

test("a reply that streamed no thinking stores no part", { tags: ["slow"] }, async () => {
  expect(await storedPartsAfter([{ role: "assistant", content: ANSWER }])).toBeNull();
});
