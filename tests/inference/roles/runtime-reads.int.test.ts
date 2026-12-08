// The runtime's reads a caller makes by id or by provider: a capability or explanation read of a connection answers a
// foreign id and an absent id with the same text, so the pair is no existence oracle; and a hosted row with no
// tokenizer answers the word read as unavailable.
// @subject packages/inference/src/roles/runtime-reads.ts
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

test("a capability or explanation read of someone else's connection, and of one that does not exist, is one refusal", async () => {
  await using root = await createRuntimeRoot();
  const own = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "own-model", capability: generationCapability() });
  const stranger = await root.principalFor((await root.actor()).id);
  const owner = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const absent = root.idSource.typeId(ID_PREFIX.userConnection);
  const refusal = (id: string): object => ({ name: "ProviderError", kind: "invalid", retryable: false, message: `connection ${id} not found` });

  expect(await root.app.runtime.capabilities.for({ connectionId: own.connectionId, principal: owner, signal, reach: "held" })).toMatchObject({
    capability: { kind: "generation" },
  });
  await expect(root.app.runtime.capabilities.for({ connectionId: own.connectionId, principal: stranger, signal, reach: "held" })).rejects.toMatchObject(
    refusal(own.connectionId),
  );
  await expect(root.app.runtime.capabilities.for({ connectionId: absent, principal: owner, signal, reach: "held" })).rejects.toMatchObject(refusal(absent));
  await expect(root.app.runtime.capabilities.explain({ connectionId: own.connectionId, task: "chat", principal: stranger, signal })).rejects.toMatchObject(
    refusal(own.connectionId),
  );
  await expect(root.app.runtime.capabilities.explain({ connectionId: absent, task: "chat", principal: owner, signal })).rejects.toMatchObject(refusal(absent));
});

test("a hosted row with no tokenizer reads its words as unavailable", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "hosted-model", capability: generationCapability() });
  expect(await root.app.runtime.catalogs.tokenize(connection, ["hello"], new AbortController().signal)).toEqual({ available: false, words: [] });
});
