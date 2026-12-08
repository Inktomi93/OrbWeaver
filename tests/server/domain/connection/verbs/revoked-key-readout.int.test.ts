// @subject packages/inference/src/resolve/availability.ts
// A revoked key bound to chat names why it was revoked, and the Connections page still reads: the revoked row's role
// carries the cause for its stored reason, and every other row and role reads as it did.
import type { CredRevokedReason } from "@orb/contracts/credentials";
import { CRED_REVOKED_REASONS } from "@orb/contracts/credentials";
import type { UnavailableCause } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";

// Past the probe throttle window, so each recorded failure is its own probe.
const PROBE_GAP_MS = 2 * 60_000;
// Far past any strike limit: the loop stops at the first probe that revokes.
const STRIKES_MAX = 10;
const STRUCK_PROVIDER = testProviderId(OPENAI_PROVIDER_ID);

// The wire cause each stored reason reads as: the contract this case pins.
const CAUSES: Record<CredRevokedReason, UnavailableCause> = {
  ["auth_failed"]: "key-rejected",
  unreachable: "key-revoked-unreachable",
  user: "key-revoked-by-user",
};

const NO_DIAL: typeof fetch = () => Promise.reject(new Error("no provider is dialled by a readout"));

interface Revocation {
  readonly root: ServerTestHarness;
  readonly connectionId: UserConnectionId;
  readonly credentialId: UserCredentialId;
  /** Script what the provider answers to the next dials. */
  readonly answerWith: (answer: typeof fetch) => void;
}

async function probe({ root, connectionId }: Revocation): ReturnType<ServerTestHarness["services"]["connection"]["probe"]> {
  const principal = await root.principalFor(root.ownerId);
  return await root.services.connection.probe({ signal: new AbortController().signal, principal, connectionId });
}

// Each reason through the production path that writes it: a key check the scripted provider fails, or the owner's verb.
const REVOKE: Record<CredRevokedReason, (revocation: Revocation) => Promise<void>> = {
  ["auth_failed"]: async (revocation) => {
    revocation.answerWith(() => Promise.resolve(Response.json({ error: { message: "Invalid API key" } }, { status: HTTP_STATUS.unauthorized })));
    const health = await probe(revocation);
    if (health.status !== "revoked") {
      throw new Error(`the provider's rejection read as ${health.status}, not a revocation`);
    }
  },
  unreachable: async (revocation) => {
    // The shape the transport raises for a host that does not answer: undici's fetch failure over a coded system error.
    // A bare TypeError reads as our own broken request and is no verdict.
    revocation.answerWith(() =>
      Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })),
    );
    for (let strike = 0; strike < STRIKES_MAX; strike += 1) {
      if ((await probe(revocation)).status === "revoked") {
        return;
      }
      revocation.root.clock.advance(PROBE_GAP_MS);
    }
    throw new Error("the remote failure streak never revoked the key");
  },
  user: async ({ root, credentialId }) => {
    await root.services.credentials.markRevokedByUser({ principal: await root.principalFor(root.ownerId), credentialId });
  },
};

test.for(CRED_REVOKED_REASONS)("a key revoked for %s bound to chat reads its own cause and leaves every model role readable", async (reason) => {
  let dial: typeof fetch = NO_DIAL;
  await using root = await createServerHarness({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    startJobs: false,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: (input, init) => dial(input, init),
  });
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const struck = await root.services.credentials.add({ principal, provider: STRUCK_PROVIDER, key: "sk-struck-fixture-key-000000000000" });
  const healthy = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "sk-or-healthy-fixture-key-0000000000" });
  const chat = await caller.connection.create({ providerId: OPENAI_PROVIDER_ID, credentialId: struck.id, baseUrl: null, model: "gpt-6-luna" });
  const summarize = await caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: healthy.id,
    baseUrl: null,
    model: "openai/gpt-6-luna",
    allowBackground: true,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: chat.id });
  await caller.connection.setBinding({ task: "summarize", connectionId: summarize.id });
  await REVOKE[reason]({
    root,
    connectionId: chat.id,
    credentialId: struck.id,
    answerWith: (answer) => {
      dial = answer;
    },
  });
  // The readout below dials nothing: the cause is read from the stored reason.
  dial = NO_DIAL;
  expect((await caller.credentials.list()).find((key) => key.id === struck.id)?.revokedReason).toBe(reason);

  expect((await caller.connection.list()).map((row) => row.id)).toEqual(expect.arrayContaining([chat.id, summarize.id]));
  const roles = await caller.connection.listBindings();
  expect(roles.find((role) => role.task === "chat")).toMatchObject({ binding: { connectionId: chat.id }, resolved: null, unavailableCause: CAUSES[reason] });
  expect(roles.find((role) => role.task === "summarize")).toMatchObject({
    binding: { connectionId: summarize.id },
    resolved: { connectionId: summarize.id },
    unavailableCause: null,
  });
});
