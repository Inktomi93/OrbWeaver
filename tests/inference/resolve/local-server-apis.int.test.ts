// Each local server row lists every api its server answers (`packages/contracts/src/inference/builtin-providers.ts`
// cites the source of each), and a connection on the row can pin each of them and resolve onto that api's route.
// @subject packages/contracts/src/inference/builtin-providers.ts

import type { ChatApi, Wire } from "@orb/contracts/inference";
import { builtinProvider, CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID, coherentApis, providerIdSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

/** The rows for a server the user runs, and the apis each answers. */
const LOCAL_ROWS = ["vllm", "lm-studio", "ollama", "llama-cpp", "koboldcpp"] as const;
const LOCAL_APIS = ["chat-completions", "responses", "anthropic-messages"] as const satisfies readonly ChatApi[];
const WIRE_OF: Readonly<Record<(typeof LOCAL_APIS)[number], Wire>> = {
  "chat-completions": WIRE.openaiCompat,
  responses: WIRE.openaiCompat,
  "anthropic-messages": WIRE.anthropicMessages,
};

test.for(LOCAL_ROWS)("%s lists the chat, Responses and Messages apis, and a connection pinned to each resolves on that api's route", async (id) => {
  const provider = builtinProvider(id);
  expect(provider?.auth).toBe("endpoint");
  expect(provider === undefined ? [] : coherentApis(provider)).toEqual(LOCAL_APIS);
  await using root = await createRuntimeRoot();
  for (const api of LOCAL_APIS) {
    const resolved = await wireConnection(root, { task: "chat", providerId: providerIdSchema.parse(id), model: "local-model", api });
    expect({ api: resolved.api, wire: resolved.wire }).toEqual({ api, wire: WIRE_OF[api] });
  }
});

test("a pin the row's server does not answer is refused at the write", async () => {
  await using root = await createRuntimeRoot();
  // The positive control: the same row takes a pin it does answer.
  expect(
    (await wireConnection(root, { task: "chat", providerId: providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID), model: "local-model", api: "chat-completions" }))
      .api,
  ).toBe("chat-completions");
  await expect(
    wireConnection(root, { task: "chat", providerId: providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID), model: "local-model", api: "anthropic-messages" }),
  ).rejects.toMatchObject({ code: CONNECTION_OP_CODES.apiIncoherent });
});
