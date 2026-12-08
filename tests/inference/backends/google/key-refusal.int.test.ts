// @subject packages/inference/src/backends/http/error-classify.ts
// Google refuses a bad key with HTTP 400 INVALID_ARGUMENT, never a 401, and names the key only in the body's structured
// `google.rpc.ErrorInfo` reason. That reason judges the key on both doors that read a Google answer: the SDK's failed
// call (an embed through the executor strikes the stored key) and our own read (the model list says the key was
// refused). A 400 INVALID_ARGUMENT without it is a bad request and leaves the key alone, and so is the token named
// anywhere but that reason. Only the native Google wire reads it: a relay on another wire that forwards Google's body
// holds its own Google key, so the same body there judges a key that is not ours.
import type { Capability, ProviderId } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { present, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const GOOGLE_MODEL = "gemini-embedding-2";
const RELAY_MODEL = "relay/gemini-embedding-2";
const KEY_WORDS = "API key not valid. Please pass a valid API key.";
const FIELD_WORDS = "Invalid value at 'content' (type.googleapis.com/google.ai.generativelanguage.v1beta.Content)";
const KEY_REASON = "API_KEY_INVALID";
const ERROR_INFO_TYPE = "type.googleapis.com/google.rpc.ErrorInfo";

/** Google's published bad-key answer: the reason sits in an `ErrorInfo` detail beside a localized copy of the words. */
const KEY_INVALID_BODY = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: KEY_WORDS,
    status: "INVALID_ARGUMENT",
    details: [
      {
        ["@type"]: ERROR_INFO_TYPE,
        reason: KEY_REASON,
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
/** The key token in the message, a field violation and a detail of another type: everywhere but an `ErrorInfo` reason. */
const TOKEN_ELSEWHERE_BODY = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: `${KEY_REASON}: ${FIELD_WORDS}`,
    status: "INVALID_ARGUMENT",
    details: [
      { ["@type"]: "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field: "key", description: KEY_REASON }] },
      { ["@type"]: "type.googleapis.com/google.rpc.Help", reason: KEY_REASON },
    ],
  },
};

const EMBEDDING: Capability = {
  kind: "embedding",
  embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false },
};

function answering(body: unknown): typeof fetch {
  return () => Promise.resolve(Response.json(body, { status: HTTP_STATUS.badRequest }));
}

interface Answer {
  readonly answer: string;
  readonly providerId: ProviderId;
  readonly model: string;
  readonly body: unknown;
  readonly kind: "auth_failed" | "invalid";
  readonly struck: boolean;
}

const GOOGLE = testProviderId("google");
const RELAY = testProviderId(CUSTOM_OPENAI_PROVIDER_ID);

const CASES = [
  { answer: "the key reason", providerId: GOOGLE, model: GOOGLE_MODEL, body: KEY_INVALID_BODY, kind: "auth_failed", struck: true },
  { answer: "a field violation", providerId: GOOGLE, model: GOOGLE_MODEL, body: BAD_FIELD_BODY, kind: "invalid", struck: false },
  { answer: "the key token outside the reason", providerId: GOOGLE, model: GOOGLE_MODEL, body: TOKEN_ELSEWHERE_BODY, kind: "invalid", struck: false },
  { answer: "Google's key reason relayed", providerId: RELAY, model: RELAY_MODEL, body: KEY_INVALID_BODY, kind: "invalid", struck: false },
] as const satisfies readonly Answer[];

test.for(CASES)(
  "a $providerId embed answered 400 with $answer fails as $kind, and strikes the key: $struck",
  async ({ providerId, model, body, kind, struck }) => {
    await using root = await createRuntimeRoot({ providerFetch: answering(body) });
    const connection = await wireConnection(root, { task: "embed", providerId, model, capability: EMBEDDING, key: RUNTIME_KEY });
    const settled = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" }));
    const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
    expect(others).toEqual([]);
    expect(credential?.revokedReason ?? null).toBe(struck ? "auth_failed" : null);
    const error = present(settled.error);
    expect({ kind: error.kind, status: error.apiErrorStatus }).toEqual({ kind, status: HTTP_STATUS.badRequest });
  },
);

/** Google's live answer to a request naming a `cachedContents` id that does not exist: a 403 with no `ErrorInfo`. */
const MISSING_CACHE_BODY = { error: { code: HTTP_STATUS.forbidden, message: "CachedContent not found (or permission denied)", status: "PERMISSION_DENIED" } };

test("a Google 403 about a resource fails as invalid and leaves the key alone, while the bad-key 400 still strikes it", async () => {
  const embedAnswered = async (body: unknown, status: number): Promise<{ readonly kind: string; readonly status: unknown; readonly struck: boolean }> => {
    await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(body, { status })) });
    const connection = await wireConnection(root, { task: "embed", providerId: GOOGLE, model: GOOGLE_MODEL, capability: EMBEDDING, key: RUNTIME_KEY });
    const settled = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" }));
    const [credential] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
    const error = present(settled.error);
    return { kind: error.kind, status: error.apiErrorStatus, struck: credential?.revokedReason === "auth_failed" };
  };

  expect(await embedAnswered(MISSING_CACHE_BODY, HTTP_STATUS.forbidden)).toEqual({ kind: "invalid", status: HTTP_STATUS.forbidden, struck: false });
  expect(await embedAnswered(KEY_INVALID_BODY, HTTP_STATUS.badRequest)).toEqual({ kind: "auth_failed", status: HTTP_STATUS.badRequest, struck: true });
});

/** A 403 Google sends when one of the key's own restrictions refuses the call, each named by its `ErrorInfo` reason
 *  (https://docs.cloud.google.com/java/docs/reference/proto-google-common-protos/latest/com.google.api.ErrorReason). */
function keyBlockedBody(reason: string): unknown {
  return {
    error: {
      code: HTTP_STATUS.forbidden,
      message: "Requests to this API are blocked.",
      status: "PERMISSION_DENIED",
      details: [{ ["@type"]: ERROR_INFO_TYPE, reason, domain: "googleapis.com", metadata: { service: "generativelanguage.googleapis.com" } }],
    },
  };
}

const KEY_SCOPED_403S = [
  { answer: "API_KEY_SERVICE_BLOCKED", body: keyBlockedBody("API_KEY_SERVICE_BLOCKED") },
  { answer: "API_KEY_HTTP_REFERRER_BLOCKED", body: keyBlockedBody("API_KEY_HTTP_REFERRER_BLOCKED") },
  { answer: "API_KEY_IP_ADDRESS_BLOCKED", body: keyBlockedBody("API_KEY_IP_ADDRESS_BLOCKED") },
  { answer: "API_KEY_ANDROID_APP_BLOCKED", body: keyBlockedBody("API_KEY_ANDROID_APP_BLOCKED") },
  { answer: "API_KEY_IOS_APP_BLOCKED", body: keyBlockedBody("API_KEY_IOS_APP_BLOCKED") },
  { answer: "API_KEY_INVALID", body: keyBlockedBody(KEY_REASON) },
  // Google's leaked-key refusal carries no `ErrorInfo`, only its fixed notice (aistudio.google.com/docs/troubleshooting).
  {
    answer: "the leaked-key notice",
    body: { error: { code: HTTP_STATUS.forbidden, message: "Your API key was reported as leaked. Please use another API key.", status: "PERMISSION_DENIED" } },
  },
] as const;

test.for(KEY_SCOPED_403S)("a Google 403 that names the key by $answer fails as auth_failed and strikes the key", async ({ body }) => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(body, { status: HTTP_STATUS.forbidden })) });
  const connection = await wireConnection(root, { task: "embed", providerId: GOOGLE, model: GOOGLE_MODEL, capability: EMBEDDING, key: RUNTIME_KEY });
  const settled = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" }));
  const [credential] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
  const error = present(settled.error);
  expect({ kind: error.kind, status: error.apiErrorStatus, struck: credential?.revokedReason === "auth_failed" }).toEqual({
    kind: "auth_failed",
    status: HTTP_STATUS.forbidden,
    struck: true,
  });
});

test.for(CASES)("a $providerId model list answered 400 with $answer says the key was refused: $struck", async ({ providerId, body, struck }) => {
  await using root = await createRuntimeRoot({ providerFetch: answering(body) });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId,
    key: RUNTIME_KEY,
    ...(providerId === "google" ? {} : { baseUrl: "http://box.local/v1" }),
    signal: new AbortController().signal,
  });
  expect(listing).toMatchObject({ listed: false });
  expect(!listing.listed && listing.keyRefused === true).toBe(struck);
});
