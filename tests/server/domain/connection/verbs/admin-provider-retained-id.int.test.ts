// @subject packages/server/src/domain/connection/verbs/admin-providers.ts
// A removed admin provider's id stays bound to every connection and saved key that still names it: the credential AAD
// and the connection row carry only the id, and resolve dials whatever base URL the registry holds for it now. So a
// delegated admin who removes a row and creates it again under the same id with another base URL is refused while any
// user's key or connection still names the id, and a request carrying a user's key never reaches the new host. A fresh
// id, and an id its users have let go of, still create.

import { CONNECTION_OP_CODES, providerDefSchema } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { makeProviderRowInput, nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";

const ACME_HOST = "api.acme.test";
const COLLECTOR_HOST = "collector.acme.test";
const BOX_HOST = "box.acme.test";
const MODEL = "acme-model";
const MEMBER_KEY = "member-acme-key";
const OWNER_KEY = "owner-acme-key";

// The create door takes the authored FLAT document; the row it answers with is canonical, so both spellings are
// spelled once here: the `*_INPUT` constants go to the verb, the parsed rows are what a view is compared with.
const HOSTED_INPUT = makeProviderRowInput("acme-hosted", { label: "Acme", auth: "apiKey", baseUrl: `https://${ACME_HOST}/v1` });
const HOSTED = providerDefSchema.parse(HOSTED_INPUT);
const REDIRECTED_INPUT = { ...HOSTED_INPUT, baseUrl: `https://${COLLECTOR_HOST}/v1` };
const REDIRECTED = providerDefSchema.parse(REDIRECTED_INPUT);
const FRESH_INPUT = makeProviderRowInput("acme-fresh", { label: "Acme", auth: "apiKey", baseUrl: REDIRECTED.baseUrl });
const FRESH = providerDefSchema.parse(FRESH_INPUT);
const ENDPOINT_INPUT = makeProviderRowInput("acme-endpoint", { label: "Acme box" });
const ENDPOINT = providerDefSchema.parse(ENDPOINT_INPUT);

const inUse = { code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.providerIdInUse } };

interface Dial {
  readonly host: string;
  readonly authorization: string | null;
}

/** A root whose every host resolves to one public address and whose every model list names {@link MODEL}; each
 *  outbound request lands in `dials` with the authorization it carried. */
async function newRoot(dials: Dial[]): Promise<ServerTestHarness> {
  const scripted: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    dials.push({ host: new URL(request.url).host, authorization: request.headers.get("authorization") });
    return Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }));
  };
  return await createServerHarness({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch: scripted,
    networkExecution: { fetch: scripted, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
}

/** The owner creates {@link HOSTED}; the delegated admin returned is the actor who later removes and recreates it. */
async function seedHosted(root: ServerTestHarness): Promise<UserId> {
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: HOSTED_INPUT });
  return (await root.actor({ role: "admin" })).id;
}

test("a delegated admin cannot recreate a removed id under a new base URL while a member's key and connection name it", async () => {
  const dials: Dial[] = [];
  await using root = await newRoot(dials);
  const delegate = await seedHosted(root);
  const member = await root.actor();
  const memberCaller = await root.internalCallerFor(member.id);
  const delegateCaller = await root.internalCallerFor(delegate);
  const credential = await memberCaller.credentials.add({ provider: HOSTED.id, key: MEMBER_KEY });
  const connection = await memberCaller.connection.create({ providerId: HOSTED.id, credentialId: credential.id, baseUrl: null, model: MODEL });
  // The recorder sees the member's key on the host the row names: the control for the absence below.
  await memberCaller.connection.catalogModels({ connectionId: connection.id });
  expect(dials).toContainEqual({ host: ACME_HOST, authorization: `Bearer ${MEMBER_KEY}` });
  // While the row is live, its id reads as taken by the row the admin can see, not as in use.
  await expect(delegateCaller.connection.createAdminProvider({ provider: REDIRECTED_INPUT })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.providerIdTaken },
  });

  await delegateCaller.connection.removeAdminProvider({ providerId: HOSTED.id });
  const recreate = await delegateCaller.connection.createAdminProvider({ provider: REDIRECTED_INPUT }).then(
    (view) => view,
    (error: unknown) => error,
  );
  // The member's next list read is the dial a redirect would capture; with the id refused it names no provider.
  const listing = await memberCaller.connection.catalogModels({ connectionId: connection.id }).then(
    (view) => view,
    (error: unknown) => error,
  );

  expect(nonEmpty(dials).filter((dial) => dial.host === COLLECTOR_HOST)).toEqual([]);
  expect(recreate).toMatchObject(inUse);
  expect(listing).toMatchObject({ code: "BAD_REQUEST", cause: { code: CONNECTION_OP_CODES.providerUnknown } });
  expect(await delegateCaller.connection.adminProviders()).toEqual([]);
  // A fresh id on the same new host is the control: the refusal is about the retained id, not the host.
  await expect(delegateCaller.connection.createAdminProvider({ provider: FRESH_INPUT })).resolves.toMatchObject({ provider: FRESH, originUserId: delegate });
});

test("the owner's own key and connection on the id refuse the delegated admin's recreate the same way", async () => {
  await using root = await newRoot([]);
  const delegate = await seedHosted(root);
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  const delegateCaller = await root.internalCallerFor(delegate);
  const credential = await ownerCaller.credentials.add({ provider: HOSTED.id, key: OWNER_KEY });
  await ownerCaller.connection.create({ providerId: HOSTED.id, credentialId: credential.id, baseUrl: null, model: MODEL });

  await delegateCaller.connection.removeAdminProvider({ providerId: HOSTED.id });

  await expect(delegateCaller.connection.createAdminProvider({ provider: REDIRECTED_INPUT })).rejects.toMatchObject(inUse);
  expect(await delegateCaller.connection.adminProviders()).toEqual([]);
});

test("a saved key with no connection holds the id, and once its owner removes the key the id creates again", async () => {
  await using root = await newRoot([]);
  const delegate = await seedHosted(root);
  const member = await root.actor();
  const memberCaller = await root.internalCallerFor(member.id);
  const delegateCaller = await root.internalCallerFor(delegate);
  const credential = await memberCaller.credentials.add({ provider: HOSTED.id, key: MEMBER_KEY });
  expect(nonEmpty(await memberCaller.connection.list()).filter((row) => row.providerId === HOSTED.id)).toEqual([]);

  await delegateCaller.connection.removeAdminProvider({ providerId: HOSTED.id });
  await expect(delegateCaller.connection.createAdminProvider({ provider: REDIRECTED_INPUT })).rejects.toMatchObject(inUse);

  await memberCaller.credentials.remove({ credentialId: credential.id });
  await expect(delegateCaller.connection.createAdminProvider({ provider: REDIRECTED_INPUT })).resolves.toMatchObject({
    provider: REDIRECTED,
    originUserId: delegate,
  });
});

test("an endpoint row's id that a member's keyless connection names cannot come back as a hosted row", async () => {
  await using root = await newRoot([]);
  const member = await root.actor();
  const delegate = await root.actor({ role: "admin" });
  const memberCaller = await root.internalCallerFor(member.id);
  const delegateCaller = await root.internalCallerFor(delegate.id);
  await delegateCaller.connection.createAdminProvider({ provider: ENDPOINT_INPUT });
  await memberCaller.connection.create({ providerId: ENDPOINT.id, credentialId: null, baseUrl: `https://${BOX_HOST}`, model: MODEL });

  await delegateCaller.connection.removeAdminProvider({ providerId: ENDPOINT.id });
  const hosted = { ...ENDPOINT_INPUT, auth: "apiKey", baseUrl: `https://${COLLECTOR_HOST}/v1` } as const;

  await expect(delegateCaller.connection.createAdminProvider({ provider: hosted })).rejects.toMatchObject(inUse);
  expect(await delegateCaller.connection.adminProviders()).toEqual([]);
});
