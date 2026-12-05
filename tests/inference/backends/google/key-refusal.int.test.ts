// @subject packages/inference/src/backends/http/error-classify.ts
// Google refuses a bad key with HTTP 400 INVALID_ARGUMENT, never a 401, and names the key only in the body's structured
// `google.rpc.ErrorInfo` reason. That reason judges the key on both doors that read a Google answer: the SDK's failed
// call (an embed through the executor strikes the stored key) and our own read (the model list says the key was
// refused). A 400 INVALID_ARGUMENT without it is a bad request and leaves the key alone.
import type { Capability } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "gemini-embedding-001";
const KEY_WORDS = "API key not valid. Please pass a valid API key.";
const FIELD_WORDS = "Invalid value at 'content' (type.googleapis.com/google.ai.generativelanguage.v1beta.Content)";

/** Google's published bad-key answer: the reason sits in an `ErrorInfo` detail beside a localized copy of the words. */
const KEY_INVALID_BODY = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: KEY_WORDS,
    status: "INVALID_ARGUMENT",
    details: [
      {
        ["@type"]: "type.googleapis.com/google.rpc.ErrorInfo",
        reason: "API_KEY_INVALID",
        domain: "googleapis.com",
        metadata: { service: "generativelanguage.googleapis.com" },
      },
      { ["@type"]: "type.googleapis.com/google.rpc.LocalizedMessage", locale: "en-US", message: KEY_WORDS },
    ],
  },
};
/** A malformed request: the same status and status name, with a field violation in place of the key reason. */
const BAD_FIELD_BODY = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: FIELD_WORDS,
    status: "INVALID_ARGUMENT",
    details: [{ ["@type"]: "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field: "content", description: FIELD_WORDS }] }],
  },
};

const EMBEDDING: Capability = {
  kind: "embedding",
  embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false },
};

function answering(body: unknown): typeof fetch {
  return () => Promise.resolve(Response.json(body, { status: HTTP_STATUS.badRequest }));
}

const CASES = [
  { answer: "the key reason", body: KEY_INVALID_BODY, kind: "auth_failed", struck: true, refused: true },
  { answer: "a field violation", body: BAD_FIELD_BODY, kind: "invalid", struck: false, refused: false },
] as const;

test.for(CASES)("a Google embed answered 400 with $answer fails as $kind, and strikes the key: $struck", async ({ body, kind, struck }) => {
  await using root = await createRuntimeRoot({ providerFetch: answering(body) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: MODEL, capability: EMBEDDING, key: RUNTIME_KEY });
  const settled = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" }));
  const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
  expect(others).toEqual([]);
  expect(credential?.revokedReason ?? null).toBe(struck ? "auth_failed" : null);
  const error = present(settled.error);
  expect({ kind: error.kind, status: error.apiErrorStatus }).toEqual({ kind, status: HTTP_STATUS.badRequest });
});

test.for(CASES)("a Google model list answered 400 with $answer says the key was refused: $refused", async ({ body, refused }) => {
  await using root = await createRuntimeRoot({ providerFetch: answering(body) });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: "google",
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
  expect(listing).toMatchObject({ listed: false });
  expect(!listing.listed && listing.keyRefused === true).toBe(refused);
});
