// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// The router's catalog states no max completion tokens for this row. The fold must leave the output cap on the kind
// floor, marked assumed, rather than fabricate 32,768 from the absence: a bug-report model whose real cap is larger
// was clamped to 32,768, and the stated window still holds the reply to its own share.
import { outputCeilingOf } from "@orb/contracts/inference";
import { resolveChat } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = "openrouter";
const CHAT_MODEL = "vendor/chat-model";
const WINDOW = 200_000;
const ASKED_REPLY = 64_000;

/** The router's model list answers `rows` on its chat list and nothing on any side list. */
function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

test("a router row with no stated output cap keeps the cap assumed and sends a preset's larger reply", async () => {
  const row = {
    id: CHAT_MODEL,
    architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
    ["context_length"]: WINDOW,
    ["supported_parameters"]: [],
  };
  await using root = await createRuntimeRoot({ providerFetch: catalog([row]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model: CHAT_MODEL });
  const { capability } = await root.services.connection.capabilities({ principal, connectionId: created.id, signal: new AbortController().signal });
  if (capability.kind !== "generation") {
    throw new Error(`${CHAT_MODEL} resolved as ${capability.kind}`);
  }
  const generation = capability.generation;

  expect(generation.context.window).toBe(WINDOW);
  expect(generation.context.windowEstimated).toBeUndefined();
  expect(generation.output.maxTokensEstimated).toBe(true);
  expect(generation.output.maxTokens.max).toBe(4096);
  // The stated window is still a limit — a guessed cap beside it is held to half the window — never to 32,768.
  expect(outputCeilingOf(generation)).toBe(100_000);
  expect(resolveChat({ maxOutputTokens: ASKED_REPLY }, generation).maxOutputTokens).toBe(ASKED_REPLY);
});
