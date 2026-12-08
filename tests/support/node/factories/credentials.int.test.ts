// @subject tests/support/node/factories/credentials.ts
// @subject tests/support/node/factories/rows/credentials.ts

import { credentialExecutionEvidenceOf, credentialViewSchema } from "@orb/contracts/credentials";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { auditLogs, userCredentials } from "@orb/db";
import { DomainNoCredentialError } from "@orb/kit/errors";
import { CREDENTIALS_OP_CODES } from "@orb/server/domain/credentials";
import { and, eq } from "drizzle-orm";
import { testProviderId } from "../../iso/inference-identities.ts";
import { expect, test } from "../fixtures.ts";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "../server.ts";
import { makeResolvedSecret } from "./credentials.ts";
import { makeResolved } from "./resolved-connection.ts";
import { seedApiKeySecretRows, seedUserCredentialRows } from "./rows/credentials.ts";

const KEY = "synthetic-corpus-credential";
const REPLACEMENT_KEY = "replacement-corpus-credential";

test("a resolved credential builder carries real dispatched-key authority into the credential owner's strike", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const resolved = await seedApiKeySecretRows(root, { principal, provider: OPENROUTER_PROVIDER_ID, key: KEY });
  const foreign = await root.actor();
  const caller = await root.internalCallerFor(root.ownerId);
  await expect(
    makeResolvedSecret(root, {
      ownerId: foreign.id,
      credentialId: resolved.credentialId,
      providerId: testProviderId(OPENROUTER_PROVIDER_ID),
    }),
  ).rejects.toBeInstanceOf(DomainNoCredentialError);
  await root.services.credentials.maybeRevokeOnAuthFailed({
    ...credentialExecutionEvidenceOf(resolved),
    ownerId: foreign.id,
    errorKind: "auth_failed",
    errorMessage: "foreign owner cannot spend this witness",
  });
  expect((await caller.credentials.list()).find((row) => row.id === resolved.credentialId)?.revokedAt).toBeNull();
  await root.services.credentials.maybeRevokeOnAuthFailed({
    ...credentialExecutionEvidenceOf(resolved),
    ownerId: principal.userId,
    errorKind: "auth_failed",
    errorMessage: "scripted provider rejected the dispatched key",
  });
  expect((await caller.credentials.list()).find((row) => row.id === resolved.credentialId)?.revokedReason).toBe("auth_failed");
  await expect(
    makeResolvedSecret(root, {
      ownerId: principal.userId,
      credentialId: resolved.credentialId,
      providerId: testProviderId(OPENROUTER_PROVIDER_ID),
    }),
  ).rejects.toBeInstanceOf(DomainNoCredentialError);
});

test("the real keyless builder needs no storage and carries no dispatched credential authority", async () => {
  await using root = await createServerHarness({ secretBoxKey: null });
  const principal = await root.principalFor(root.ownerId);
  const resolved = await makeResolvedSecret(root, {
    ownerId: principal.userId,
    providerId: testProviderId(CUSTOM_OPENAI_PROVIDER_ID),
    credentialId: null,
  });
  // The whole authority: a kind field here would be a second home for what the provider row's `auth` states.
  expect({ ...resolved }).toEqual({ secret: null, credentialId: null, executionWitness: null });
  expect(credentialExecutionEvidenceOf(resolved)).toEqual({ credentialId: null, executionWitness: null });
  expect(makeResolved({ credential: resolved }).task).toBe("chat");
  expect(makeResolved({ credential: resolved, task: "embed" }).task).toBe("embed");
  expect(await root.db.select().from(userCredentials)).toEqual([]);
});

test("an unknown provider cannot create resolved authority or leave credential and audit effects", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const before = { credentials: await root.db.select().from(userCredentials), audit: await root.db.select().from(auditLogs) };
  await expect(seedApiKeySecretRows(root, { principal, provider: "unregistered-test-provider", key: KEY })).rejects.toMatchObject({
    code: CREDENTIALS_OP_CODES.providerUnknown,
  });
  expect({ credentials: await root.db.select().from(userCredentials), audit: await root.db.select().from(auditLogs) }).toEqual(before);
});

test("the actual credential producer seals fresh material, preserves the returned identity and emits secret-free audit/view data", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const params = { principal, provider: CUSTOM_OPENAI_PROVIDER_ID, label: "Corpus endpoint", key: KEY };
  const first = await seedUserCredentialRows(root, params);
  root.clock.advance(1);
  const second = await seedUserCredentialRows(root, params);
  expect(first.row.id).toBe(first.view.id);
  expect(first.row.ownerId).toBe(principal.userId);
  expect(second.row.id).not.toBe(first.row.id);
  expect(second.row.label).not.toBe(first.row.label);
  expect(second.row.iv).not.toBe(first.row.iv);
  expect(first.row.ciphertext).not.toBe(Buffer.from(KEY).toString("base64"));
  expect(credentialViewSchema.parse(first.view)).toEqual(first.view);
  expect(first.audit).toMatchObject([{ actorUserId: principal.userId, entityId: first.view.id, action: "credential.add" }]);
  expect(JSON.stringify({ view: first.view, audit: first.audit })).not.toContain(KEY);
  const resolved = await root.services.credentials.resolve({ ownerId: principal.userId, credentialId: first.row.id, providerId: first.row.provider });
  expect({ ...resolved }).toEqual({ secret: KEY, credentialId: first.row.id, executionWitness: expect.any(Object) });
  const caller = await root.internalCallerFor(root.ownerId);
  const enabled = await caller.credentials.storageStatus();
  expect(enabled).toEqual({ enabled: true });
  root.clock.advance(1);
  await caller.credentials.markRevokedByUser({ credentialId: first.view.id });
  const revoked = (await caller.credentials.list()).find((view) => view.id === first.view.id);
  expect(revoked).toEqual({ ...first.view, revokedAt: root.clock.now(), revokedReason: "user", updatedAt: root.clock.now() });
  root.clock.advance(1);
  const replaced = await caller.credentials.replace({ credentialId: first.view.id, key: REPLACEMENT_KEY });
  expect(replaced).toEqual({ ...first.view, updatedAt: root.clock.now() });
  const rotated = await root.db
    .select()
    .from(userCredentials)
    .where(and(eq(userCredentials.id, replaced.id), eq(userCredentials.ownerId, principal.userId)))
    .get();
  if (rotated === undefined) {
    throw new Error("native credential replacement lost its owned canon");
  }
  expect(rotated.iv).not.toBe(first.row.iv);
  expect(rotated.ciphertext).not.toBe(first.row.ciphertext);
  expect(await root.services.credentials.resolve({ ownerId: principal.userId, credentialId: replaced.id, providerId: replaced.provider })).toMatchObject({
    secret: REPLACEMENT_KEY,
    credentialId: first.view.id,
  });
  const listed = await caller.credentials.list();
  expect(listed).toEqual([replaced, second.view]);
  const audit = await root.db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.actorUserId, principal.userId), eq(auditLogs.entityId, replaced.id)))
    .orderBy(auditLogs.createdAt, auditLogs.id);
  expect(audit.map((row) => row.action)).toEqual(["credential.add", "credential.markRevokedByUser", "credential.replace"]);
  const publicLifecycle = JSON.stringify({ enabled, created: first.view, revoked, replaced, listed, audit });
  for (const secret of [KEY, REPLACEMENT_KEY, first.row.ciphertext, first.row.iv, first.row.tag, rotated.ciphertext, rotated.iv, rotated.tag]) {
    expect(publicLifecycle).not.toContain(secret);
  }
});

test("a foreign credential ID cannot manufacture a resolved secret or widen the real routed list", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const owner = await root.principalFor(root.ownerId);
  const capture = await seedUserCredentialRows(root, { principal: owner, provider: CUSTOM_OPENAI_PROVIDER_ID, key: KEY });
  const foreign = await root.actor();
  await expect(makeResolvedSecret(root, { ownerId: foreign.id, credentialId: capture.row.id, providerId: capture.row.provider })).rejects.toBeInstanceOf(
    DomainNoCredentialError,
  );
  const foreignCaller = await root.internalCallerFor(foreign.id);
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  expect(await foreignCaller.credentials.storageStatus()).toEqual(await ownerCaller.credentials.storageStatus());
  expect(await foreignCaller.credentials.list()).toEqual([]);
  expect(await ownerCaller.credentials.list()).toEqual([capture.view]);
  const before = { credentials: await root.db.select().from(userCredentials), audit: await root.db.select().from(auditLogs) };
  await expect(foreignCaller.credentials.replace({ credentialId: capture.view.id, key: REPLACEMENT_KEY })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect({ credentials: await root.db.select().from(userCredentials), audit: await root.db.select().from(auditLogs) }).toEqual(before);
});

test("disabled deployment storage refuses before producing a credential or audit row", async () => {
  await using root = await createServerHarness({ secretBoxKey: null });
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  expect(await caller.credentials.storageStatus()).toEqual({ enabled: false });
  const credentialsBefore = await root.db.select().from(userCredentials);
  const auditBefore = await root.db.select().from(auditLogs);
  const refused = seedApiKeySecretRows(root, { principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: KEY });
  await expect(refused).rejects.toMatchObject({ code: CREDENTIALS_OP_CODES.disabled });
  await expect(refused).rejects.toThrow("Per-user credential storage is disabled");
  expect(await root.db.select().from(userCredentials)).toEqual(credentialsBefore);
  expect(await root.db.select().from(auditLogs)).toEqual(auditBefore);
});
