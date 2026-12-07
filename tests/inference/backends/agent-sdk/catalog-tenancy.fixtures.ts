// Whose daemon catalog a read is answered from (D372): the owner and the one key it lists under, a subscription token or
// an API key. A held success, a held failure or a stored snapshot of one key never answers another key's read, the same
// owner's or another's, and a replaced key's listing goes with that key even while its runtime directory stays shared. A
// warm that read the key's old secret stores nothing once the key holds another.
// The scripted executable answers per credential, so each case reads which key's answer a listing or a resolve carries.
import type { AgentSdkAuth, ConnectionView, ModelListing } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import { ANTHROPIC_API_KEY_ENV, CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshDb, physicalSdkScenario } from "@orb/testkit/node/composed";
import type { SdkScriptSpawn } from "@orb/testkit/node/helpers";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import type { RootFor } from "./child-credential.fixtures.ts";

// Synthetic secrets of no real shape: the scripted executable picks its answer by exactly these values.
const FIRST_SECRET = "catalog-tenancy-first-secret-0123456789";
const SECOND_SECRET = "catalog-tenancy-second-secret-0123456789";
const SHARING_SECRET = "catalog-tenancy-sharing-secret-0123456789";
// Each key's daemon lists a different model, so a listing names whose answer it is.
const FIRST_MODELS = [{ value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", description: "first key's model" }];
const SECOND_MODELS = [{ value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus", description: "second key's model" }];
// Account text the runtime quotes back on a refusal: one owner's, which no other owner may read.
const FIRST_REFUSAL = "organization catalog-tenancy-first is over its spend limit";
const SECOND_REFUSAL = "invalid x-api-key";
const TOKEN_REFUSAL = "OAuth token has been revoked";

/** One saved key: its owner, the sign-in it was saved for and its id. */
interface OwnedKey {
  readonly ownerId: UserId;
  readonly auth: AgentSdkAuth;
  readonly credentialId: UserCredentialId;
}

/** The scripted executable answering each credential with its own scenario; a credential it was not given fails the spawn. */
function perCredentialSpawn(spawns: ReadonlyMap<string, SdkScriptSpawn>): SdkScriptSpawn {
  return (input) => {
    const secret = input.env[ANTHROPIC_API_KEY_ENV] ?? input.env[CLAUDE_OAUTH_TOKEN_ENV];
    const spawn = secret === undefined ? undefined : spawns.get(secret);
    if (spawn === undefined) {
      throw new Error("the controlled daemon was spawned with a credential the case never saved");
    }
    return spawn(input);
  };
}

async function savedKey(root: ServerTestHarness, ownerId: UserId, auth: AgentSdkAuth, secret: string): Promise<OwnedKey> {
  const principal = await root.principalFor(ownerId);
  const credential = await root.services.credentials.add({ principal, provider: builtinAgentSdkRow(auth).id, key: secret });
  return { ownerId, auth, credentialId: credential.id };
}

async function draftListing(root: ServerTestHarness, key: OwnedKey): Promise<ModelListing> {
  return await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(key.ownerId),
    providerId: builtinAgentSdkRow(key.auth).id,
    credentialId: key.credentialId,
  });
}

/** A new connection of this key on the daemon alias `model`. */
async function connectionOn(root: ServerTestHarness, key: OwnedKey, model: string): Promise<ConnectionView> {
  return await root.services.connection.create({
    principal: await root.principalFor(key.ownerId),
    providerId: builtinAgentSdkRow(key.auth).id,
    credentialId: key.credentialId,
    baseUrl: null,
    model,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
  });
}

/** The model a turn on the connection sends: the daemon alias read through the catalog its key answered, or the alias
 *  itself when the catalog read holds no row for it. */
async function modelResolvedOn(root: ServerTestHarness, connection: ConnectionView): Promise<string> {
  const principal = await root.principalFor(connection.ownerId);
  const { resolved } = await root.app.runtime.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: connection.id,
  });
  return resolved.model;
}

async function resolvedModel(root: ServerTestHarness, key: OwnedKey, model: string): Promise<string> {
  return await modelResolvedOn(root, await connectionOn(root, key, model));
}

/** Two owners on two API keys: each listing and each resolve reads the answer of the owner's own key. */
export async function ownersSeeTheirOwnCatalog(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const firstKey = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const secondKey = await savedKey(root, (await root.actor()).id, "apiKey", SECOND_SECRET);

  expect(await draftListing(root, firstKey)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(await draftListing(root, secondKey)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
  expect(await resolvedModel(root, secondKey, "opus")).toBe("claude-opus-5-5");
  expect(await resolvedModel(root, firstKey, "sonnet")).toBe("claude-sonnet-5-5");
}

/** One owner's two API keys, which may belong to two organizations: each lists its own key's answer. */
export async function ownerKeysSeeTheirOwnCatalog(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const firstKey = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const secondKey = await savedKey(root, root.ownerId, "apiKey", SECOND_SECRET);

  expect(await draftListing(root, firstKey)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(await draftListing(root, secondKey)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** One owner's refused key: its reason quotes that owner's account, and another owner's read inside the failure hold
 *  still asks its own key and lists. */
export async function ownerFailureStaysWithOwner(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ catalogError: FIRST_REFUSAL });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const firstKey = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const secondKey = await savedKey(root, (await root.actor()).id, "apiKey", SECOND_SECRET);

  expect(await draftListing(root, firstKey)).toMatchObject({ listed: false, reason: expect.stringContaining(FIRST_REFUSAL) });
  const listed = await draftListing(root, secondKey);
  expect(listed).toMatchObject({ listed: true, models: [{ id: "opus" }] });
  expect(JSON.stringify(listed)).not.toContain(FIRST_REFUSAL);
}

/** Another owner's key the runtime refuses never lists as healthy on the first owner's held success. */
export async function refusedKeyNeverListsOnAnotherOwnersSuccess(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ catalogError: SECOND_REFUSAL });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const firstKey = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const secondKey = await savedKey(root, (await root.actor()).id, "apiKey", SECOND_SECRET);

  expect(await draftListing(root, firstKey)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(await draftListing(root, secondKey)).toMatchObject({ listed: false, reason: expect.stringContaining(SECOND_REFUSAL) });
}

/** Replacing an API key's secret drops what the old secret listed, so the next read asks the new one without a refresh. */
export async function replacedKeyListsAfresh(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });

  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId: key.credentialId, key: SECOND_SECRET });
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** A replaced key's stored listing goes with it, so a restarted process asks the new secret instead of reading the old
 *  secret's snapshot. */
export async function replacedKeySnapshotDoesNotOutliveRestart(rootFor: RootFor): Promise<void> {
  using held = await freshDb();
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let key: OwnedKey;
  {
    await using root = await rootFor({ db: held.db, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
    lineage = { ownerId: root.ownerId, clock: root.clock, ids: root.ids };
    key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
    expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
    await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId: key.credentialId, key: SECOND_SECRET });
  }
  await using restarted = await rootFor({ db: held.db, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false, ...lineage });
  expect(await draftListing(restarted, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** A saved key's draft listing asks the daemon every time: a key the account refuses after one good listing lists as
 *  refused, never from its own held success. */
export async function keyRefusedAfterSuccessListsRefused(rootFor: RootFor): Promise<void> {
  await using listing = physicalSdkScenario({ models: FIRST_MODELS });
  await using refusing = physicalSdkScenario({ catalogError: SECOND_REFUSAL });
  // The key's daemon answer, swapped between reads: the account refuses the key once it has listed.
  const answers = new Map([[FIRST_SECRET, listing.spawn]]);
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: perCredentialSpawn(answers), startJobs: false });
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });

  answers.set(FIRST_SECRET, refusing.spawn);
  expect(await draftListing(root, key)).toMatchObject({ listed: false, reason: expect.stringContaining(SECOND_REFUSAL) });
}

/** A key the owner revoked and then cleared lists from a live ask, never from the success held before the revoke. */
export async function clearedRevokedKeyListsLive(rootFor: RootFor): Promise<void> {
  await using listing = physicalSdkScenario({ models: FIRST_MODELS });
  await using refusing = physicalSdkScenario({ catalogError: SECOND_REFUSAL });
  const answers = new Map([[FIRST_SECRET, listing.spawn]]);
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: perCredentialSpawn(answers), startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });

  await root.services.credentials.markRevokedByUser({ principal, credentialId: key.credentialId });
  answers.set(FIRST_SECRET, refusing.spawn);
  await root.services.credentials.clearRevoked({ principal, credentialId: key.credentialId });
  expect(await draftListing(root, key)).toMatchObject({ listed: false, reason: expect.stringContaining(SECOND_REFUSAL) });
}

/** The stored catalog rows that name a key, read through the admin settings list. */
async function storedCatalogRowsOf(root: ServerTestHarness, key: OwnedKey): Promise<readonly string[]> {
  const admin = await root.internalCallerFor(root.ownerId);
  const { rows } = await admin.settings.listGlobalSettings();
  return rows.map((row) => row.key).filter((stored) => stored.includes(key.credentialId));
}

/** Removing a key deletes its stored catalog row and only its own, even while another token keeps the shared runtime
 *  directory. */
export async function removedKeyDropsOnlyItsStoredRow(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const removed = await savedKey(root, root.ownerId, "oauthToken", FIRST_SECRET);
  const kept = await savedKey(root, root.ownerId, "oauthToken", SECOND_SECRET);
  expect(await draftListing(root, removed)).toMatchObject({ listed: true });
  expect(await draftListing(root, kept)).toMatchObject({ listed: true });
  // Positive control: each listing stored one row naming its own key.
  expect((await storedCatalogRowsOf(root, removed)).length).toBe(1);
  expect((await storedCatalogRowsOf(root, kept)).length).toBe(1);

  await root.services.credentials.remove({ principal: await root.principalFor(root.ownerId), credentialId: removed.credentialId });
  expect(await storedCatalogRowsOf(root, removed)).toEqual([]);
  expect((await storedCatalogRowsOf(root, kept)).length).toBe(1);
}

/** An operator refresh drops every held catalog and every stored snapshot, so the next read asks its key again, in the
 *  running process and in a restarted one that never read the scope. */
export async function refreshAsksEveryKeyAgain(rootFor: RootFor): Promise<void> {
  using held = await freshDb();
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  // The one key's daemon answer, swapped between reads: a read that does not ask again still shows the earlier one.
  const answers = new Map([[FIRST_SECRET, first.spawn]]);
  const sdkSpawn = perCredentialSpawn(answers);
  const providerId = builtinAgentSdkRow("apiKey").id;
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let key: OwnedKey;
  {
    await using root = await rootFor({ db: held.db, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
    lineage = { ownerId: root.ownerId, clock: root.clock, ids: root.ids };
    key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
    expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
    answers.set(FIRST_SECRET, second.spawn);
    await root.app.runtime.catalogs.refresh(providerId);
    expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
  }
  answers.set(FIRST_SECRET, first.spawn);
  await using restarted = await rootFor({ db: held.db, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false, ...lineage });
  await restarted.app.runtime.catalogs.refresh(providerId);
  expect(await draftListing(restarted, key)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
}

/** One owner's two subscription tokens share a runtime directory but never a catalog: a token the runtime refuses never
 *  lists as healthy on the owner's other token's held success. */
export async function refusedTokenNeverListsOnOwnersOtherToken(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ catalogError: TOKEN_REFUSAL });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const firstToken = await savedKey(root, root.ownerId, "oauthToken", FIRST_SECRET);
  const secondToken = await savedKey(root, root.ownerId, "oauthToken", SECOND_SECRET);

  expect(await draftListing(root, firstToken)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  expect(await draftListing(root, secondToken)).toMatchObject({ listed: false, reason: expect.stringContaining(TOKEN_REFUSAL) });
}

/** Replacing a subscription token drops what the old secret listed even while another token keeps the shared runtime
 *  directory, so the next resolve and the next listing ask the new secret. */
export async function replacedSharedTokenListsAfresh(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const token = await savedKey(root, root.ownerId, "oauthToken", FIRST_SECRET);
  // The owner's other token is never listed; it only keeps the subscription directory shared through the replace.
  await savedKey(root, root.ownerId, "oauthToken", SHARING_SECRET);
  expect(await draftListing(root, token)).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });

  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId: token.credentialId, key: SECOND_SECRET });
  // A resolve warms through the held catalog, unlike a listing, so only the replace's release makes it ask the new secret.
  expect(await resolvedModel(root, token, "opus")).toBe("claude-opus-5-5");
  expect(await draftListing(root, token)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** A resolve warm that read the key's secret just before a replace rotated it, and lists after the replace released the
 *  key's catalog, holds and stores nothing of the old secret's answer: the next resolve and listing ask the new secret. */
export async function warmReadBeforeReplaceStoresNothing(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const connection = await connectionOn(root, key, "opus");
  const { credentials } = root.services;
  const resolveSaved = credentials.resolve;
  const oldSecretSpawns = first.environments.length;
  // The resolve's read of the key returns the old secret only once the replace has rotated the key and released its
  // catalog, so the warm that lists with it starts after the release.
  using interleave = vi.spyOn(credentials, "resolve").mockImplementationOnce(async (params) => {
    const old = await resolveSaved(params);
    await credentials.replace({ principal, credentialId: key.credentialId, key: SECOND_SECRET });
    return old;
  });

  expect(await modelResolvedOn(root, connection)).toBe("opus");
  // Positive control: the replace ran inside the resolve, and the warm after it listed with the old secret.
  expect(interleave).toHaveBeenCalled();
  expect(first.environments.length).toBe(oldSecretSpawns + 1);
  expect(await storedCatalogRowsOf(root, key)).toEqual([]);

  expect(await modelResolvedOn(root, connection)).toBe("claude-opus-5-5");
  expect((await storedCatalogRowsOf(root, key)).length).toBe(1);
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** The control: a resolve warm with no replace beside it holds and stores the key's answer. */
export async function warmWithoutReplaceStores(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using root = await rootFor({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    sdkSpawn: perCredentialSpawn(new Map([[FIRST_SECRET, first.spawn]])),
    startJobs: false,
  });
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const connection = await connectionOn(root, key, "sonnet");
  expect(await storedCatalogRowsOf(root, key)).toEqual([]);

  expect(await modelResolvedOn(root, connection)).toBe("claude-sonnet-5-5");
  expect((await storedCatalogRowsOf(root, key)).length).toBe(1);
  // The held answer serves the next resolve without asking the daemon again.
  const spawns = first.environments.length;
  expect(await modelResolvedOn(root, connection)).toBe("claude-sonnet-5-5");
  expect(first.environments.length).toBe(spawns);
}

/** A resolve warm whose own re-read of the key saw the old secret, and a replace that lands right after it: the warm has
 *  passed the secret check, so only the epoch re-reads after it keep the old secret's list out of the held answer and the
 *  store. */
export async function replaceAfterTheWarmsRereadStoresNothing(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, first.spawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const connection = await connectionOn(root, key, "opus");
  const { credentials } = root.services;
  const resolveSaved = credentials.resolve;
  const oldSecretSpawns = first.environments.length;
  let reads = 0;
  let replacedAfterReread = false;
  // The resolve's own read of the key is the first, and the warm's re-read after its listing is the second: it still
  // returns the old secret, and the replace rotates and releases the key right behind it.
  using interleave = vi.spyOn(credentials, "resolve").mockImplementation(async (params) => {
    const secret = await resolveSaved(params);
    reads += 1;
    if (reads === 2) {
      await credentials.replace({ principal, credentialId: key.credentialId, key: SECOND_SECRET });
      replacedAfterReread = true;
    }
    return secret;
  });

  expect(await modelResolvedOn(root, connection)).toBe("opus");
  // Positive control: the warm listed with the old secret, and the replace ran after the re-read that approved it.
  expect(interleave).toHaveBeenCalledTimes(2);
  expect(replacedAfterReread).toBe(true);
  expect(first.environments.length).toBe(oldSecretSpawns + 1);
  expect(await storedCatalogRowsOf(root, key)).toEqual([]);

  interleave.mockRestore();
  expect(await modelResolvedOn(root, connection)).toBe("claude-opus-5-5");
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** A key replaced while its listing is in flight: the replace releases the runtime scope under the listing, so the old
 *  secret's warm fails after the key's catalog was released. Neither its failure nor an answer is held or stored for the
 *  key, so the next resolve and listing ask the new secret instead of being served a failure or the old list. */
export async function replaceDuringTheListingHoldsNothing(rootFor: RootFor): Promise<void> {
  await using held = physicalSdkScenario({ models: FIRST_MODELS, catalogHold: true });
  await using second = physicalSdkScenario({ models: SECOND_MODELS });
  let replaceWhileListing: (() => Promise<void>) | undefined;
  let replaced: Promise<void> | undefined;
  // The spawn is the listing starting, and the held daemon never answers: the replace runs now, with the listing in flight.
  const holdingSpawn: SdkScriptSpawn = (input) => {
    replaced = replaceWhileListing?.() ?? Promise.reject(new Error("the case armed no replace"));
    return held.spawn(input);
  };
  const sdkSpawn = perCredentialSpawn(
    new Map([
      [FIRST_SECRET, holdingSpawn],
      [SECOND_SECRET, second.spawn],
    ]),
  );
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const connection = await connectionOn(root, key, "opus");
  using warned = vi.spyOn(root.logger, "warn");
  replaceWhileListing = async (): Promise<void> => {
    await root.services.credentials.replace({ principal, credentialId: key.credentialId, key: SECOND_SECRET });
  };

  expect(await modelResolvedOn(root, connection)).toBe("opus");
  // Positive control: the replace finished while the old secret's listing was in flight, and this key's warm failed for it.
  await replaced;
  expect(held.environments.length).toBe(1);
  expect(warned).toHaveBeenCalledWith(expect.objectContaining({ cache: expect.stringContaining(key.credentialId) }), expect.any(String));
  expect(await storedCatalogRowsOf(root, key)).toEqual([]);

  expect(await modelResolvedOn(root, connection)).toBe("claude-opus-5-5");
  expect(await draftListing(root, key)).toMatchObject({ listed: true, models: [{ id: "opus" }] });
}

/** A key removed after its listing came back and before the warm re-reads it: the re-read finds no key, the listing
 *  reads as a failure, and nothing is left stored under the removed key. */
export async function removeBeforeTheRereadStoresNothing(rootFor: RootFor): Promise<void> {
  await using first = physicalSdkScenario({ models: FIRST_MODELS });
  await using root = await rootFor({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    sdkSpawn: perCredentialSpawn(new Map([[FIRST_SECRET, first.spawn]])),
    startJobs: false,
  });
  const principal = await root.principalFor(root.ownerId);
  const key = await savedKey(root, root.ownerId, "apiKey", FIRST_SECRET);
  const { credentials } = root.services;
  const resolveSaved = credentials.resolve;
  let reads = 0;
  let removedBeforeReread = false;
  // The listing's own read of the key is the first; the warm's re-read after the daemon answers is the second, and the key
  // is removed just before it.
  using interleave = vi.spyOn(credentials, "resolve").mockImplementation(async (params) => {
    reads += 1;
    if (reads === 2) {
      await credentials.remove({ principal, credentialId: key.credentialId });
      removedBeforeReread = true;
    }
    return await resolveSaved(params);
  });

  const listing = await draftListing(root, key);
  // Positive control: the daemon was asked, and the key was gone when the warm came to re-read it.
  expect(interleave).toHaveBeenCalledTimes(2);
  expect(removedBeforeReread).toBe(true);
  expect(first.environments.length).toBe(1);
  expect(listing).toMatchObject({ listed: false });
  expect(await storedCatalogRowsOf(root, key)).toEqual([]);
}
