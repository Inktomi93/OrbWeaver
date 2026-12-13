// @subject packages/server/src/domain/connection/substrate/admission.ts
// A saved key is sealed to the provider it was saved for, so a connection may name it only on that provider. A create, a
// provider-moving update and a draft catalog read that pair a key with another provider are refused at the door with
// their own code, before anything is stored or dialed; the same key on its own provider is admitted.
import { CONNECTION_OP_CODES, declaredCapabilitySchema } from "@orb/contracts/inference";
import { builtinAgentSdkRow, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

const API_KEY = "credential-provider-admission-key";
const MODEL = "sonnet";
const DECLARED = declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } });
const MISMATCH = { code: CONNECTION_OP_CODES.credentialProviderMismatch };

test("a key saved for one agent-sdk sign-in is refused on the other at create, update and draft read, and admitted on its own", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const apiRow = builtinAgentSdkRow("apiKey");
  const subscriptionRow = builtinAgentSdkRow("oauthToken");
  const key = await root.services.credentials.add({ principal, provider: apiRow.id, key: API_KEY });
  const signal = new AbortController().signal;

  const crossed = root.services.connection.create({
    principal,
    providerId: subscriptionRow.id,
    credentialId: key.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: DECLARED,
  });
  await expect(crossed).rejects.toMatchObject(MISMATCH);
  expect(nonEmpty(await root.services.connection.list({ principal })).filter((row) => row.credentialId === key.id)).toEqual([]);

  await expect(root.services.connection.draftCatalogModels({ principal, signal, providerId: subscriptionRow.id, credentialId: key.id })).rejects.toMatchObject(
    MISMATCH,
  );

  // Positive control: the same key on the provider it was saved for saves, so the refusals above are the pairing's.
  const own = await root.services.connection.create({
    principal,
    providerId: apiRow.id,
    credentialId: key.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: DECLARED,
  });
  await expect(root.services.connection.update({ principal, connectionId: own.id, patch: { providerId: subscriptionRow.id } })).rejects.toMatchObject(MISMATCH);
  expect(await root.services.connection.get({ principal, connectionId: own.id })).toMatchObject({ providerId: apiRow.id, credentialId: key.id });
});
