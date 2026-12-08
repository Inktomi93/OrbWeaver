// @subject packages/inference/src/backends/http/fetch-json.ts
// @subject packages/inference/src/backends/http/error-classify.ts
// A provider that echoes the request key inside a relayed upstream body spells it two escaping levels deep: the upstream
// wrote one character as a `\u` escape, and the relay escaped the upstream body again as a JSON string. Neither door that
// shows a provider's words to the user (our own read's error line and the SDK's failed call) shows any of the key, and
// both still show the provider's words (Tier-3b-Providers §10.14).

import type { Capability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const RELAY_WORDS = "upstream said";
const KEY_TAIL = RUNTIME_KEY.slice(1);

/** The upstream's own body, its key's first character written as a `\u` escape. */
const UPSTREAM_BODY = `{"error":{"message":"bad key \\u${(RUNTIME_KEY.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}${KEY_TAIL}"}}`;
/** The relay's answer: the upstream body carried as a JSON string, so every escape in it is escaped again. */
const RELAYED = { error: { message: `${RELAY_WORDS}: ${UPSTREAM_BODY}` } };

const EMBEDDING: Capability = {
  kind: "embedding",
  embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false },
};

function relaying(): typeof fetch {
  return () => Promise.resolve(Response.json(RELAYED, { status: HTTP_STATUS.badRequest }));
}

test("a model list's error line shows the relay's words and none of a doubly escaped key", async () => {
  await using root = await createRuntimeRoot({ providerFetch: relaying() });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    key: RUNTIME_KEY,
    baseUrl: "http://box.local/v1",
    signal: new AbortController().signal,
  });
  const reason = listing.listed ? "" : listing.reason;
  expect(reason).toContain(RELAY_WORDS);
  expect(reason).not.toContain(KEY_TAIL);
});

test("a failed call's error shows the relay's words and none of a doubly escaped key", async () => {
  await using root = await createRuntimeRoot({ providerFetch: relaying() });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "relay/embedder",
    capability: EMBEDDING,
    key: RUNTIME_KEY,
  });
  const settled = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" }));
  const error = present(settled.error);
  expect(error.message).toContain(RELAY_WORDS);
  expect(error.message).not.toContain(KEY_TAIL);
});
