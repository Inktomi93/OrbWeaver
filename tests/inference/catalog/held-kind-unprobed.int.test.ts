// @subject packages/inference/src/resolve/fact-readers.ts
// A listed model whose reader has no per-model probe already holds every fact it will get, so a held read takes its
// kind from what it holds and never from the `coldAs` stand-in an "everywhere" embedder preview asks with. OpenAI's
// list reader has no probe: its chat model reads as the chat model it is, exactly as the same row on a compatible server.
import type { Task } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENAI = OPENAI_PROVIDER_ID;
const CUSTOM_OPENAI = CUSTOM_OPENAI_PROVIDER_ID;
const CHAT_MODEL = "gpt-5-mini";
const ROWS = [
  { id: CHAT_MODEL, object: "model", ["owned_by"]: "system" },
  { id: "text-embedding-3-small", object: "model", ["owned_by"]: "system" },
];

function listHost(): typeof fetch {
  return () => Promise.resolve(Response.json({ object: "list", data: ROWS }));
}

/** The tasks a held read gives a saved chat-model row as the embedder preview asks, after its list was read once. */
async function heldTasks(providerId: typeof OPENAI | typeof CUSTOM_OPENAI): Promise<readonly Task[]> {
  await using root = await createRuntimeRoot({ providerFetch: listHost() });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const baseUrl = providerId === CUSTOM_OPENAI ? RUNTIME_ENDPOINT : null;
  const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl, model: CHAT_MODEL });
  await root.services.connection.capabilities({ reach: "list", principal, connectionId: created.id, signal: new AbortController().signal });
  return await root.app.runtime.modelTasks(created, { reach: "held", coldAs: "embedding" });
}

test("an OpenAI chat model listed but unprobed reads its chat tasks on a held read, like a compatible server's", async () => {
  // The control: a compatible server's list has no reader, so its held read already counts as holding the kind.
  const control = await heldTasks(CUSTOM_OPENAI);
  expect(control).toContain("chat");
  expect(control).not.toContain("embed");
  expect(await heldTasks(OPENAI)).toEqual(control);
});
