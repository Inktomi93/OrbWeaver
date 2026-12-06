// Native Gemini model facts the curated rows state from the vendor's docs and the operator-key probe that
// `docs/law/google-gemini-api-surface.md` records: which ids continue a conversation that ends on a model turn.
// @subject packages/inference/src/capability/sources/curated/google.ts
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

/** A root whose Google host lists nothing and answers every send with one finished reply, counting the sends. */
async function googleRoot(sends: { count: number }): Promise<Awaited<ReturnType<typeof createRuntimeRoot>>> {
  const frame = { candidates: [{ content: { role: "model", parts: [{ text: "F G H" }] }, finishReason: "STOP" }] };
  return await createRuntimeRoot({
    providerFetch: (input, init) => {
      if (new Request(input, init).method === "GET") {
        return Promise.resolve(Response.json({ models: [] }));
      }
      sends.count += 1;
      return Promise.resolve(new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    },
  });
}

test("Gemini 4 and the 3.6 Flash that serves gemini-3.5-flash refuse a model-turn tail, and 3.1 Flash-Lite continues it", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ models: [] })) });
  const prefillOf = async (model: string): Promise<boolean | undefined> =>
    generation((await wireConnection(root, { task: "chat", providerId: "google", model })).capability).turns?.assistantPrefill;

  expect(await prefillOf("gemini-4-hydrogen")).toBe(false);
  expect(await prefillOf("gemini-4-carbon")).toBe(false);
  expect(await prefillOf("gemini-3.5-flash")).toBe(false);
  expect(await prefillOf("gemini-3.1-flash-lite")).toBe(true);
  expect(await prefillOf("gemini-3-flash-preview")).toBe(true);
});

test("a continue on gemini-3.5-flash and on Gemini 4 is refused before the send, and the same continue on 3.1 Flash-Lite is sent", async () => {
  const sends = { count: 0 };
  await using root = await googleRoot(sends);
  const continueOn = async (model: string): Promise<unknown> =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      api: "google-generative-ai",
      connection: await wireConnection(root, { task: "chat", providerId: "google", model }),
      params: {},
      systemPrompt: { static: "Continue the sequence.", dynamic: "" },
      history: [
        { role: "user", content: [textPart("Write the alphabet.")] },
        { role: "assistant", content: [textPart("A B C D E")] },
      ],
    });

  for (const model of ["gemini-3.5-flash", "gemini-4-hydrogen"]) {
    await expect(continueOn(model), model).rejects.toMatchObject({ kind: "uncomposable", retryable: false });
  }
  expect(sends.count).toBe(0);
  await continueOn("gemini-3.1-flash-lite");
  expect(sends.count).toBe(1);
});
