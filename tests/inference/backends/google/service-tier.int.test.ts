// A Gemini turn that a tier other than Standard served says its cost is recorded at the Standard rate: no route price
// carries a tier, and Flex bills at half. The tier is the one the reply's `usageMetadata` names, else the one the
// connection's `extras` asked for when the reply names none. A Standard turn says nothing.
// @subject packages/inference/src/backends/google/chat.ts
// @subject packages/inference/src/backends/google/usage.ts
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { textPart } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const USAGE = { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 };

/** Google's stream host: one finished reply whose usage names `servedTier`, or no tier when it is `null`. */
function tierHost(servedTier: string | null): typeof fetch {
  const frame = {
    candidates: [{ content: { role: "model", parts: [{ text: "Hi." }] }, finishReason: "STOP" }],
    usageMetadata: { ...USAGE, ...(servedTier === null ? {} : { serviceTier: servedTier }) },
  };
  return (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "GET"
        ? Response.json({ models: [] })
        : new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
    );
}

async function tierNotes(servedTier: string | null, extras?: JsonObject): Promise<readonly unknown[]> {
  await using root = await createRuntimeRoot({ providerFetch: tierHost(servedTier) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.5-flash-lite",
    ...(extras === undefined ? {} : { extras }),
  });
  const turn: ChatResult = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "Say hi.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });
  return turn.events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.serviceTierPricedStandard ? [{ value: event.value, route: event.route }] : [],
  );
}

test("a turn the reply says Flex served notes the Standard-rate cost with the tier and route, and a Standard turn says nothing", async () => {
  expect(await tierNotes("flex")).toEqual([{ value: "flex", route: expect.objectContaining({ provider: "google", wire: "google-generative-ai" }) }]);
  expect(await tierNotes("standard")).toEqual([]);
});

test("a turn whose extras ask for Flex notes it when the reply names no tier, and the reply's own tier wins when it does", async () => {
  expect(await tierNotes(null, { serviceTier: "flex" })).toEqual([
    { value: "flex", route: expect.objectContaining({ provider: "google", wire: "google-generative-ai" }) },
  ]);
  // Priority asked but Standard served: the cost recorded is the cost charged, so nothing to note.
  expect(await tierNotes("standard", { serviceTier: "priority" })).toEqual([]);
  expect(await tierNotes(null)).toEqual([]);
});
