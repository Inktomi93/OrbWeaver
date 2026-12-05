// @subject packages/server/src/domain/credentials/verbs/replace.ts
// @subject packages/server/src/domain/credentials/verbs/remove.ts
// @subject packages/server/src/domain/credentials/persistence/runtime-scope.ts
// @subject packages/server/src/infra/storage/user-runtime-dir.ts
// Each runtime directory is released by its own sign-in (D372). An API-key agent-sdk credential keeps its own directory,
// because the runtime writes the key's organization caches there: replacing the key's secret or removing the key removes
// it, and the owner's other key keeps its own. The subscription directory is shared by the owner's subscription keys: it
// goes with the last of them even while an API key remains, and a replaced token's account state does not carry over.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AgentSdkAuth } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { AgentSdkQuery } from "@orb/inference";
import type { UserCredentialId } from "@orb/kit/ids";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

// The runtime's per-owner directories under `USER_RUNTIME_DIR`, spelled as the outcome.
const SUBSCRIPTION_DIR = "claude";
const API_KEY_DIR = "claude-api";
const SDK_REFUSAL = "scripted SDK refusal";
// The SDK is refused at its boundary: the verify only has to build the spawn options, which create the directory.
const refusedQuery: AgentSdkQuery = (): never => {
  throw new Error(SDK_REFUSAL);
};

/** Store a key for one sign-in, give it a connection, and run the production auth check, which prepares the directory
 *  that key's children run in. */
async function verifiedKey(root: ServerTestHarness, key: string, auth: AgentSdkAuth = "apiKey"): Promise<UserCredentialId> {
  const row = builtinAgentSdkRow(auth);
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: row.id, key });
  const connection = await root.services.connection.create({
    principal,
    providerId: row.id,
    credentialId: credential.id,
    baseUrl: null,
    model: "runtime-dir-model",
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
  });
  await expect(root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId: connection.id })).rejects.toThrow(
    SDK_REFUSAL,
  );
  await root.settleBackground();
  return credential.id;
}

function keyDir(root: ServerTestHarness, credentialId: UserCredentialId): string {
  return join(root.env.USER_RUNTIME_DIR, root.ownerId, API_KEY_DIR, credentialId);
}

function subscriptionDir(root: ServerTestHarness): string {
  return join(root.env.USER_RUNTIME_DIR, root.ownerId, SUBSCRIPTION_DIR);
}

test("replacing an API key's secret clears its directory, and the owner's other key keeps its own", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkQuery: refusedQuery });
  const principal = await root.principalFor(root.ownerId);
  const first = await verifiedKey(root, "first-runtime-dir-api-key");
  const second = await verifiedKey(root, "second-runtime-dir-api-key");
  expect([existsSync(keyDir(root, first)), existsSync(keyDir(root, second))]).toEqual([true, true]);
  expect(existsSync(join(root.env.USER_RUNTIME_DIR, root.ownerId, SUBSCRIPTION_DIR))).toBe(false);

  await root.services.credentials.replace({ principal, credentialId: first, key: "rotated-runtime-dir-api-key" });
  expect([existsSync(keyDir(root, first)), existsSync(keyDir(root, second))]).toEqual([false, true]);
});

test("removing an API key removes its directory, and the owner's other key keeps its own", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkQuery: refusedQuery });
  const principal = await root.principalFor(root.ownerId);
  const first = await verifiedKey(root, "first-runtime-dir-api-key");
  const second = await verifiedKey(root, "second-runtime-dir-api-key");
  expect([existsSync(keyDir(root, first)), existsSync(keyDir(root, second))]).toEqual([true, true]);

  await root.services.credentials.remove({ principal, credentialId: first });
  expect([existsSync(keyDir(root, first)), existsSync(keyDir(root, second))]).toEqual([false, true]);
});

test("removing the last subscription token removes the subscription directory while an API key remains", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkQuery: refusedQuery });
  const principal = await root.principalFor(root.ownerId);
  const token = await verifiedKey(root, "runtime-dir-subscription-token", "oauthToken");
  const key = await verifiedKey(root, "runtime-dir-api-key");
  expect([existsSync(subscriptionDir(root)), existsSync(keyDir(root, key))]).toEqual([true, true]);

  await root.services.credentials.remove({ principal, credentialId: token });
  expect([existsSync(subscriptionDir(root)), existsSync(keyDir(root, key))]).toEqual([false, true]);
});

test("replacing the only subscription token clears the subscription directory, and a second token keeps it", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkQuery: refusedQuery });
  const principal = await root.principalFor(root.ownerId);
  const first = await verifiedKey(root, "runtime-dir-first-token", "oauthToken");
  expect(existsSync(subscriptionDir(root))).toBe(true);

  await root.services.credentials.replace({ principal, credentialId: first, key: "runtime-dir-rotated-token" });
  expect(existsSync(subscriptionDir(root))).toBe(false);

  await verifiedKey(root, "runtime-dir-second-token", "oauthToken");
  expect(existsSync(subscriptionDir(root))).toBe(true);
  await root.services.credentials.replace({ principal, credentialId: first, key: "runtime-dir-rerotated-token" });
  expect(existsSync(subscriptionDir(root))).toBe(true);
});
