// @subject packages/inference/src/backends/wire/model-listing.ts
// The Anthropic and Google key checks read the provider's model list, and the verdict is the typed failure: a refusal
// that judges the key reads revoked, and anything else reads unreachable. The error's words are never the verdict, so
// an outage whose body quotes a bad key leaves the key standing. A connection with no key has none to judge.
import type { CredentialHealth } from "@orb/contracts/credentials";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, RUNTIME_KEY } from "../../roles/runtime.fixtures.ts";

const ANTHROPIC_KEY_WORDS = "invalid x-api-key";
const GOOGLE_KEY_WORDS = "API key not valid. Please pass a valid API key.";
const GOOGLE_KEY_INVALID = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: GOOGLE_KEY_WORDS,
    status: "INVALID_ARGUMENT",
    details: [{ ["@type"]: "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID", domain: "googleapis.com" }],
  },
};

type Backend = "anthropic" | "google";
const MODELS: Readonly<Record<Backend, string>> = { anthropic: "claude-opus-5-5", google: "gemini-3.8-flash" };

const CASES: readonly {
  readonly providerId: Backend;
  readonly answer: string;
  readonly status: number;
  readonly body: unknown;
  readonly health: CredentialHealth["status"];
}[] = [
  // The controls: a list that answers 200 leaves the key standing, so a probe that fails every keyed row cannot pass.
  { providerId: "anthropic", answer: "its model list", status: HTTP_STATUS.ok, body: { data: [], ["has_more"]: false }, health: "ok" },
  { providerId: "google", answer: "its model list", status: HTTP_STATUS.ok, body: { models: [] }, health: "ok" },
  {
    providerId: "anthropic",
    answer: "a 401",
    status: HTTP_STATUS.unauthorized,
    body: { type: "error", error: { type: "authentication_error", message: ANTHROPIC_KEY_WORDS } },
    health: "revoked",
  },
  {
    providerId: "anthropic",
    answer: "an outage quoting a bad key",
    status: HTTP_STATUS.serviceUnavailable,
    body: { type: "error", error: { type: "overloaded_error", message: `upstream said 401 ${ANTHROPIC_KEY_WORDS}` } },
    health: "unreachable",
  },
  { providerId: "google", answer: "the key reason", status: HTTP_STATUS.badRequest, body: GOOGLE_KEY_INVALID, health: "revoked" },
  {
    providerId: "google",
    answer: "an outage quoting a bad key",
    status: HTTP_STATUS.serviceUnavailable,
    body: { error: { code: HTTP_STATUS.serviceUnavailable, message: `upstream said 401 ${GOOGLE_KEY_WORDS}`, status: "UNAVAILABLE" } },
    health: "unreachable",
  },
];

async function keyCheck(root: ServerTestHarness, providerId: Backend): Promise<CredentialHealth> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model: MODELS[providerId] });
  return await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
}

test.for(CASES)("a $providerId key check answered $answer reads $health", async ({ providerId, status, body, health }) => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(body, { status })) });
  expect(await keyCheck(root, providerId)).toMatchObject({ status: health });
});

// A hosted row needs a key, so with none it is never dialed. A user's own server is dialed keyless, so a dead engine
// still reads unreachable (probe-health.int.test.ts) and one that answers reads ok (runtime-ownership.int.test.ts).
test.for(["anthropic", "google"] as const satisfies readonly Backend[])(
  "a %s connection with no key reads unchecked, though its list answers",
  async (providerId) => {
    await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ data: [], models: [] })) });
    const principal = await root.principalFor(root.ownerId);
    const row = await root.services.connection.create({ principal, providerId, credentialId: null, baseUrl: null, model: MODELS[providerId] });
    const health = await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
    expect(health).toMatchObject({ status: "unchecked" });
  },
);
