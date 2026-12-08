// @subject packages/inference/src/resolve/resolve-task.ts
// A server fact and a route fact are each read at one level: a connection's declared model-info reader is the one its
// resolve dials, and a vLLM connection pinned to `/responses` reads that route's sampler set, never the chat body's.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_ENDPOINT } from "../roles/runtime.fixtures.ts";

const MODEL = "box/model";

/** A server whose every list answers {@link MODEL}, recording each URL it is asked. */
function listingServer(asked: string[]): typeof fetch {
  return (input, init) => {
    asked.push(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }));
  };
}

function generationIn(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("a connection's declared model-info reader is the list its resolve dials", async () => {
  const asked: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: listingServer(asked) });
  const principal = await root.principalFor(root.ownerId);
  const resolveWith = async (features: { readonly modelInfoApi?: "nanogpt" }): Promise<void> => {
    const created = await root.services.connection.create({
      principal,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: RUNTIME_ENDPOINT,
      model: MODEL,
      declared: { kind: "generation", server: { detectServer: false, ...features } },
    });
    await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: created.id });
  };

  await resolveWith({ modelInfoApi: "nanogpt" });
  expect(asked).toContain(`${RUNTIME_ENDPOINT}/models?detailed=true`);
  // The control: the same row with no declaration reads the plain list.
  asked.length = 0;
  await resolveWith({});
  expect(asked).toContain(`${RUNTIME_ENDPOINT}/models`);
  expect(asked).not.toContain(`${RUNTIME_ENDPOINT}/models?detailed=true`);
});

test("a vLLM connection pinned to /responses reads that route's sampler set, and its chat route keeps the phrase ban", async () => {
  await using root = await createRuntimeRoot({ providerFetch: listingServer([]) });
  const principal = await root.principalFor(root.ownerId);
  const samplingOn = async (api: "responses" | "chat-completions"): Promise<GenerationCapability["sampling"]> => {
    const created = await root.services.connection.create({
      principal,
      providerId: VLLM_PROVIDER_ID,
      credentialId: null,
      baseUrl: RUNTIME_ENDPOINT,
      model: MODEL,
      api,
      declared: { kind: "generation", server: { detectServer: false } },
    });
    const { resolved } = await root.services.connection.resolve({
      reach: "full",
      signal: new AbortController().signal,
      principal,
      task: "chat",
      connectionId: created.id,
    });
    expect(resolved.route.api).toBe(api);
    return generationIn(resolved.capability).sampling;
  };

  const responses = await samplingOn("responses");
  expect(responses).toMatchObject({ minP: expect.any(Object), banEos: true });
  expect(responses).not.toHaveProperty("bannedStrings");
  // The control: the chat route's body carries `bad_words`, so its set states the ban.
  expect(await samplingOn("chat-completions")).toMatchObject({ bannedStrings: true, banEos: true });
});
