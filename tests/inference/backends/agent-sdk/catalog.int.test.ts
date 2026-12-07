// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// @subject packages/inference/src/catalog/listing.ts

import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { createServerHarness } from "../../roles/runtime.fixtures.ts";
import {
  clearedRevokedKeyListsLive,
  keyRefusedAfterSuccessListsRefused,
  ownerFailureStaysWithOwner,
  ownerKeysSeeTheirOwnCatalog,
  ownersSeeTheirOwnCatalog,
  refreshAsksEveryKeyAgain,
  refusedKeyNeverListsOnAnotherOwnersSuccess,
  refusedTokenNeverListsOnOwnersOtherToken,
  removeBeforeTheRereadStoresNothing,
  removedKeyDropsOnlyItsStoredRow,
  replaceAfterTheWarmsRereadStoresNothing,
  replaceDuringTheListingHoldsNothing,
  replacedKeyListsAfresh,
  replacedKeySnapshotDoesNotOutliveRestart,
  replacedSharedTokenListsAfresh,
  warmReadBeforeReplaceStoresNothing,
  warmWithoutReplaceStores,
} from "./catalog-tenancy.fixtures.ts";

// A synthetic token of the real shape: the controlled daemon must see and redact exactly this value, so it cannot be an env read.
// ast-grep-ignore: ts-hardcoded-secret
const TOKEN = "sk-ant-oat01-0123456789abcdef0123456789abcdef";
const ROTATED = "rotated-synthetic-subscription-token";
const MODELS = [
  {
    value: "sonnet",
    resolvedModel: "claude-sonnet-5-5",
    displayName: "Sonnet",
    description: "the default",
    supportsEffort: true,
    supportedEffortLevels: ["low", "high"],
  },
];

test("native daemon discovery uses the caller's current saved credential and normalizes advertised model facts", async () => {
  await using edge = physicalSdkScenario({ models: MODELS });
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: "claude-sub", key: TOKEN });
  const foreign = await root.actor();
  await expect(
    root.services.connection.draftCatalogModels({
      signal: new AbortController().signal,
      principal: await root.principalFor(foreign.id),
      providerId: "claude-sub",
      credentialId: key.id,
    }),
  ).rejects.toMatchObject({ code: CONNECTION_OP_CODES.credentialForeign });
  expect(edge.children).toHaveLength(0);
  const draft = { signal: new AbortController().signal, principal, providerId: "claude-sub", credentialId: key.id };
  expect(await root.services.connection.draftCatalogModels(draft)).toMatchObject({
    listed: true,
    models: [{ id: "sonnet", name: "Sonnet", description: MODELS[0]?.description }],
  });
  expect(edge.environments.map((env) => env[CLAUDE_OAUTH_TOKEN_ENV])).toEqual([TOKEN]);
  const row = await root.services.connection.create({ principal, providerId: "claude-sub", credentialId: key.id, baseUrl: null, model: "sonnet" });
  const { resolved } = await root.app.runtime.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id });
  expect(resolved.model).toBe("claude-sonnet-5-5");
  expect(resolved.capability).toMatchObject({
    kind: "generation",
    generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"] } },
  });
  await root.services.credentials.replace({ principal, credentialId: key.id, key: ROTATED });
  await root.app.runtime.catalogs.refresh(row.providerId);
  expect(await root.services.connection.draftCatalogModels(draft)).toMatchObject({ listed: true });
  expect(edge.environments.map((env) => env[CLAUDE_OAUTH_TOKEN_ENV])).toEqual([TOKEN, ROTATED]);
});

test("native catalog refusal scrubs a reflected saved token from the readable reason and the actual warning", async () => {
  await using edge = physicalSdkScenario({ catalogError: `auth rejected for ${TOKEN} — refresh the token` });
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: "claude-sub", key: TOKEN });
  using warning = vi.spyOn(root.logger, "warn");
  const listing = await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal,
    providerId: "claude-sub",
    credentialId: key.id,
  });
  expect(listing.listed).toBe(false);
  if (listing.listed) {
    throw new Error("the controlled daemon refusal unexpectedly listed models");
  }
  expect(listing.reason).toContain("auth rejected");
  expect(listing.reason).toContain("refresh the token");
  expect(listing.reason).not.toContain(TOKEN);
  expect(edge.environments.map((env) => env[CLAUDE_OAUTH_TOKEN_ENV])).toEqual([TOKEN]);
  const logs = JSON.stringify(warning.mock.calls, (_key, value: unknown) =>
    value instanceof Error ? { ...Object.fromEntries(Object.entries(value)), message: value.message, stack: value.stack, cause: value.cause } : value,
  );
  expect(logs).toContain("auth rejected");
  expect(logs).not.toContain(TOKEN);
});

test("native catalog error prose remains readable, markup-free, control-free and bounded", async () => {
  await using edge = physicalSdkScenario({ catalogError: `<html><body><h1>Daemon died</h1><p>exit\u0007 ${"filler ".repeat(300)}</p></body></html>` });
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: "claude-sub", key: TOKEN });
  const listing = await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal,
    providerId: "claude-sub",
    credentialId: key.id,
  });
  expect(listing.listed).toBe(false);
  if (listing.listed) {
    throw new Error("the controlled daemon refusal unexpectedly listed models");
  }
  expect(listing.reason).toContain("Daemon died");
  expect(listing.reason).not.toContain("<h1>");
  expect(listing.reason).not.toContain("\u0007");
  expect(listing.reason.length).toBeLessThan(600);
});

// catalog-tenancy.fixtures.ts owns the tenancy cases.
test("two owners on two keys each list and resolve from their own key's catalog", async () => {
  await expect(ownersSeeTheirOwnCatalog(createServerHarness)).resolves.toBeUndefined();
});

test("one owner's two API keys each list from their own key's catalog", async () => {
  await expect(ownerKeysSeeTheirOwnCatalog(createServerHarness)).resolves.toBeUndefined();
});

test("one owner's refused catalog read never answers another owner's", async () => {
  await expect(ownerFailureStaysWithOwner(createServerHarness)).resolves.toBeUndefined();
});

test("a key the runtime refuses never lists as healthy on another owner's held success", async () => {
  await expect(refusedKeyNeverListsOnAnotherOwnersSuccess(createServerHarness)).resolves.toBeUndefined();
});

test("replacing an API key clears its cached listing", async () => {
  await expect(replacedKeyListsAfresh(createServerHarness)).resolves.toBeUndefined();
});

test("a replaced key's stored listing is not read after a restart", async () => {
  await expect(replacedKeySnapshotDoesNotOutliveRestart(createServerHarness)).resolves.toBeUndefined();
});

test("a key the account refuses after one good listing lists as refused", async () => {
  await expect(keyRefusedAfterSuccessListsRefused(createServerHarness)).resolves.toBeUndefined();
});

test("a revoked key cleared by its owner lists from a live ask, not the success held before the revoke", async () => {
  await expect(clearedRevokedKeyListsLive(createServerHarness)).resolves.toBeUndefined();
});

test("removing a key deletes only that key's stored catalog row", async () => {
  await expect(removedKeyDropsOnlyItsStoredRow(createServerHarness)).resolves.toBeUndefined();
});

test("an operator refresh asks every key again, in the running process and after a restart", async () => {
  await expect(refreshAsksEveryKeyAgain(createServerHarness)).resolves.toBeUndefined();
});

test("one owner's refused subscription token never lists as healthy on the owner's other token", async () => {
  await expect(refusedTokenNeverListsOnOwnersOtherToken(createServerHarness)).resolves.toBeUndefined();
});

test("replacing a subscription token clears its cached listing while another token shares the directory", async () => {
  await expect(replacedSharedTokenListsAfresh(createServerHarness)).resolves.toBeUndefined();
});

test("a resolve warm that read a key's secret before a replace stores nothing for the old secret", async () => {
  await expect(warmReadBeforeReplaceStoresNothing(createServerHarness)).resolves.toBeUndefined();
});

test("a resolve warm with no replace beside it stores the key's answer", async () => {
  await expect(warmWithoutReplaceStores(createServerHarness)).resolves.toBeUndefined();
});

test("a replace right after a warm's re-read of the key stores nothing and holds nothing of the old secret", async () => {
  await expect(replaceAfterTheWarmsRereadStoresNothing(createServerHarness)).resolves.toBeUndefined();
});

test("a replace while a listing is in flight holds and stores nothing for the key", async () => {
  await expect(replaceDuringTheListingHoldsNothing(createServerHarness)).resolves.toBeUndefined();
});

test("a key removed before the warm re-reads it leaves nothing stored", async () => {
  await expect(removeBeforeTheRereadStoresNothing(createServerHarness)).resolves.toBeUndefined();
});
