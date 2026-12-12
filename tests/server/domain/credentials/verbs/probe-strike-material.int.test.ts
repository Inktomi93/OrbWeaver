// @subject packages/server/src/domain/credentials/verbs/record-probe-outcome.ts
// A key check's verdict is about the key material it sent. When the owner replaces the key while the check is in flight,
// the old key's refusal must not strike the new key, and the old key's acceptance must not clear a revoke on the new one.
// Both wires that read a refusal reach the same row half: an openai-compatible 401 and Google's 400 whose `ErrorInfo`
// reason names the key.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { ProviderId } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { CREDENTIALS_OP_CODES } from "@orb/server/domain/credentials";
import { PUBLIC_PEER_ADDRESS, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeKeyedEvidence, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";

const OLD_KEY = "probe-material-old-key";
const NEW_KEY = "probe-material-new-key";
const ENDPOINT = "http://127.0.0.1:9999/v1";
// Past the one-check-a-minute window, inside the held model list's life.
const PROBE_GAP_MS = 120_000;

type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

/** Google's published bad-key answer: the reason sits in an `ErrorInfo` detail. */
const GOOGLE_KEY_INVALID = {
  error: {
    code: HTTP_STATUS.badRequest,
    message: "API key not valid. Please pass a valid API key.",
    status: "INVALID_ARGUMENT",
    details: [{ ["@type"]: "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID", domain: "googleapis.com" }],
  },
};

interface Wire {
  readonly providerId: ProviderId;
  readonly baseUrl: string | null;
  readonly model: string;
  readonly accept: () => Response;
  readonly refusal: () => Response;
}

const ENCODER = "probe-material-encoder";
const GEMINI_ENCODER = "gemini-embedding-001";

const WIRES = {
  ["openai-compat 401"]: {
    providerId: testProviderId(TEST_PROVIDER_ID),
    baseUrl: ENDPOINT,
    model: ENCODER,
    accept: () => Response.json({ data: [{ id: ENCODER }] }),
    refusal: () => Response.json({ error: { message: "Invalid API key" } }, { status: HTTP_STATUS.unauthorized }),
  },
  ["google 400 API_KEY_INVALID"]: {
    providerId: testProviderId("google"),
    baseUrl: null,
    model: GEMINI_ENCODER,
    accept: () => Response.json({ models: [{ name: `models/${GEMINI_ENCODER}`, supportedGenerationMethods: ["embedContent"] }] }),
    refusal: () => Response.json(GOOGLE_KEY_INVALID, { status: HTTP_STATUS.badRequest }),
  },
} as const satisfies Record<string, Wire>;

interface Checked {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly credentialId: Awaited<ReturnType<ServerTestHarness["services"]["credentials"]["add"]>>["id"];
  readonly check: () => Promise<CredentialHealth>;
}

/** One owner, one key and one connection on it. A first check is accepted, which also holds the model list the check's
 *  resolve reads, so the check after it dials the server once: that dial is answered by `answer`. */
async function checkedConnection(stack: AsyncDisposableStack, wire: Wire, answer: (checked: Omit<Checked, "check">) => Promise<Response>): Promise<Checked> {
  let subject: Omit<Checked, "check"> | undefined;
  const dials: string[] = [];
  const root = stack.use(
    await createServerHarness({
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      startJobs: false,
      providerFetch: async (input) => {
        if (subject === undefined) {
          return wire.accept();
        }
        dials.push(String(input instanceof Request ? input.url : input));
        return await answer(subject);
      },
    }),
  );
  const principal = await root.principalFor(root.ownerId);
  const saved = await root.services.credentials.add({ principal, provider: wire.providerId, key: OLD_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: wire.providerId,
    credentialId: saved.id,
    baseUrl: wire.baseUrl,
    model: wire.model,
    declared: { kind: "embedding", embedding: { dims: 3 }, server: { detectServer: false } },
  });
  const check = (): Promise<CredentialHealth> => root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId: row.id });
  expect(await check()).toMatchObject({ status: "ok" });
  root.clock.advance(PROBE_GAP_MS);
  subject = { root, principal, credentialId: saved.id };
  return {
    ...subject,
    check: async (): Promise<CredentialHealth> => {
      const health = await check();
      // The scripted answer reached exactly the check's own dial.
      expect(dials).toHaveLength(1);
      return health;
    },
  };
}

async function storedKey(checked: Omit<Checked, "check">): Promise<{ readonly revokedReason: string | null }> {
  const [key, ...others] = await checked.root.services.credentials.list({ principal: checked.principal });
  expect(others).toEqual([]);
  return { revokedReason: key?.revokedReason ?? null };
}

test.for(Object.entries(WIRES))("a %s refusal of the key the check sent strikes it", async ([, wire]) => {
  await using stack = new AsyncDisposableStack();
  const checked = await checkedConnection(stack, wire, () => Promise.resolve(wire.refusal()));
  expect(await checked.check()).toMatchObject({ status: "revoked" });
  expect(await storedKey(checked)).toEqual({ revokedReason: "auth_failed" });
});

test.for(Object.entries(WIRES))("a %s refusal of a key replaced during the check leaves the new key standing", async ([, wire]) => {
  await using stack = new AsyncDisposableStack();
  const checked = await checkedConnection(stack, wire, async ({ root, principal, credentialId }) => {
    await root.services.credentials.replace({ principal, credentialId, key: NEW_KEY });
    return wire.refusal();
  });
  // The stored key was never checked, so the answer is no verdict and nothing is written.
  expect(await checked.check()).toMatchObject({ status: "unchecked" });
  expect(await storedKey(checked)).toEqual({ revokedReason: null });
});

test("the old key's acceptance does not clear a revoke the owner placed on its replacement during the check", async () => {
  await using stack = new AsyncDisposableStack();
  const wire = WIRES["openai-compat 401"];
  const checked = await checkedConnection(stack, wire, async ({ root, principal, credentialId }) => {
    await root.services.credentials.replace({ principal, credentialId, key: NEW_KEY });
    await root.services.credentials.markRevokedByUser({ principal, credentialId });
    return wire.accept();
  });
  expect(await checked.check()).toMatchObject({ status: "unchecked" });
  expect(await storedKey(checked)).toEqual({ revokedReason: "user" });
});

test("a verdict that names one key while carrying another key's evidence is refused and writes nothing", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const provider = testProviderId(TEST_PROVIDER_ID);
  const sent = await root.services.credentials.add({ principal, provider, key: OLD_KEY, label: "sent" });
  const named = await root.services.credentials.add({ principal, provider, key: NEW_KEY, label: "named" });
  const evidence = await makeKeyedEvidence(root, { ownerId: root.ownerId, credentialId: sent.id, providerId: provider });
  const result = { status: "revoked", checkedAt: 0, reason: "scripted provider rejection" } satisfies CredentialHealth;

  await expect(
    root.services.credentials.recordProbeOutcome({
      principal,
      credential: { ...evidence, credentialId: named.id },
      localEndpoint: () => Promise.resolve(false),
      result,
    }),
  ).rejects.toMatchObject({ code: CREDENTIALS_OP_CODES.notFound });
  expect((await root.services.credentials.list({ principal })).map((key) => key.revokedReason)).toEqual([null, null]);
  // Positive control: the same evidence under its own key strikes it.
  expect(
    await root.services.credentials.recordProbeOutcome({ principal, credential: evidence, localEndpoint: () => Promise.resolve(false), result }),
  ).toMatchObject({
    status: "revoked",
  });
});

test("the acceptance of the key the check sent clears a revoke placed on that same key during the check", async () => {
  await using stack = new AsyncDisposableStack();
  const wire = WIRES["openai-compat 401"];
  const checked = await checkedConnection(stack, wire, async ({ root, principal, credentialId }) => {
    await root.services.credentials.markRevokedByUser({ principal, credentialId });
    return wire.accept();
  });
  expect(await checked.check()).toMatchObject({ status: "ok" });
  expect(await storedKey(checked)).toEqual({ revokedReason: null });
});
