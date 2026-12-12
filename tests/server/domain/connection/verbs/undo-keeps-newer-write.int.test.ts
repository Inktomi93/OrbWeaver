// A refused embedder write is undone without touching what a newer write set while its probe was open, and the undo
// itself never fails on a newer write. A label or key edit moves no vector space, so it is written at once and can land
// inside the probe; so can the removal of a row or a key the refused write started from.
// @subject packages/server/src/domain/connection/persistence/connections.ts
// @subject packages/server/src/domain/connection/persistence/bindings.ts

import type { Principal } from "@orb/contracts/identity";
import { CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { readSeedAvatar, SEED_MANIFEST } from "@orb/default-content";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const EMBEDDINGS_PATH = "/v1/embeddings";
const STEP_MS = 1000;
const embeddingRequestSchema = z.looseObject({ model: z.string() });

interface Staged {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly encoder: Awaited<ReturnType<typeof seedEmbeddingConnection>>;
  readonly clock: ReturnType<typeof createFrozenClock>;
  /** Hold the next probe of the alternate encoder; `probeOpen` settles when it reaches the server. */
  readonly holdProbe: () => { readonly probeOpen: Promise<void>; readonly release: () => void };
}

// The owner's image role points at an encoder that has an image target, so an edit that moves its model is probed. The
// alternate encoder's server answers a probe with no vector once released: the refusal.
async function withStagedEncoder(body: (staged: Staged) => Promise<void>): Promise<void> {
  const clock = createFrozenClock();
  let held: { readonly open: () => void; readonly released: Promise<void> } | null = null;
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller repairs the orbital loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({
    clock,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname === EMBEDDINGS_PATH) {
        const { model } = embeddingRequestSchema.parse(JSON.parse(await request.clone().text()));
        if (model === CORPUS_ALTERNATE_EMBED_MODEL && held !== null) {
          held.open();
          await held.released;
          return Response.json({ object: "list", model, data: [] });
        }
      }
      return await physical.execute(request);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  await root.services.settings.updateAppSettings({ principal, partial: { corpusAutoindex: true } });
  const encoder = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL, input: ["text", "image"] });
  await root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: encoder.id });

  // The first image write creates the owner's image target.
  const handle = SEED_MANIFEST.flatMap((item) => (item.kind === "character" ? [item.handle] : []))[0];
  const avatar = handle === undefined ? null : await readSeedAvatar(handle);
  if (avatar === null) {
    throw new Error("the shipped content carries no avatar for this case");
  }
  await root.app.assets.store({ automationDepth: 0, principal, ...avatar, kind: "avatar" });
  await root.settleBackground();

  await body({
    root,
    principal,
    encoder,
    clock,
    holdProbe: () => {
      const probeOpen = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      held = { open: () => probeOpen.resolve(undefined), released: release.promise };
      return { probeOpen: probeOpen.promise, release: () => release.resolve(undefined) };
    },
  });
}

test("a refused model edit goes back while a label written during its probe stays, and keeps its own stamp", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, clock, holdProbe }) => {
    const original = await root.services.connection.get({ principal, connectionId: encoder.id });
    const { probeOpen, release } = holdProbe();
    clock.advance(STEP_MS);
    const refused = root.services.connection.update({
      principal,
      connectionId: encoder.id,
      patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Refused label" },
    });
    const outcome = expect(refused).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await probeOpen;
    clock.advance(STEP_MS);
    const newer = await root.services.connection.update({ principal, connectionId: encoder.id, patch: { label: "Newer label" } });
    // Control: the interleave happened. The refused edit's model is landed, and the newer label replaced its label.
    expect(newer).toMatchObject({ model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Newer label" });
    expect(newer.updatedAt).toBeGreaterThan(original.updatedAt);

    release();
    await outcome;
    await root.settleBackground();

    const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(settled.model).toBe(original.model);
    expect(settled.label).toBe("Newer label");
    expect(settled.updatedAt).toBe(newer.updatedAt);
  });
});

test("a refused model edit with nothing newer puts the row back as it was, stamp included", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, clock, holdProbe }) => {
    const original = await root.services.connection.get({ principal, connectionId: encoder.id });
    // Armed and released at once: the alternate encoder refuses its probe without holding it.
    holdProbe().release();
    clock.advance(STEP_MS);
    await expect(
      root.services.connection.update({ principal, connectionId: encoder.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Refused label" } }),
    ).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await root.settleBackground();

    const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(settled).toMatchObject({ model: original.model, label: original.label, updatedAt: original.updatedAt });
  });
});

test("a refused edit still refuses when another row took the label it started from", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, holdProbe }) => {
    const original = await root.services.connection.get({ principal, connectionId: encoder.id });
    const other = (await root.services.connection.list({ principal })).find((row) => row.id !== encoder.id);
    if (other === undefined) {
      throw new Error("the corpus seeds a second connection");
    }
    const { probeOpen, release } = holdProbe();
    const refused = root.services.connection.update({
      principal,
      connectionId: encoder.id,
      patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Refused label" },
    });
    const outcome = expect(refused).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await probeOpen;
    // The refused edit renamed the row, so its old label is free for another row to take at once.
    const taken = await root.services.connection.update({ principal, connectionId: other.id, patch: { label: original.label } });
    expect(taken.label).toBe(original.label);

    release();
    await outcome;
    await root.settleBackground();

    const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(settled.model).toBe(original.model);
    expect(settled.label).toBe("Refused label");
    expect((await root.services.connection.get({ principal, connectionId: other.id })).label).toBe(original.label);
  });
});

test("a refused edit still refuses when the key it started from was deleted", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, holdProbe }) => {
    const credential = await root.services.credentials.add({ principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: "sk-undo-case-key" });
    const replacement = await root.services.credentials.add({ principal, provider: CUSTOM_OPENAI_PROVIDER_ID, key: "sk-undo-case-other" });
    await root.services.connection.update({ principal, connectionId: encoder.id, patch: { credentialId: credential.id } });
    const original = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(original.credentialId).toBe(credential.id);

    const { probeOpen, release } = holdProbe();
    const refused = root.services.connection.update({
      principal,
      connectionId: encoder.id,
      patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, credentialId: replacement.id },
    });
    const outcome = expect(refused).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await probeOpen;
    // Control: the refused edit's key is landed, and the key it started from backs no row now, so its removal is not queued.
    expect((await root.services.connection.get({ principal, connectionId: encoder.id })).credentialId).toBe(replacement.id);
    await root.services.credentials.remove({ principal, credentialId: credential.id });

    release();
    await outcome;
    await root.settleBackground();

    const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(settled.model).toBe(original.model);
    expect(settled.credentialId).toBeNull();
  });
});

test("a refused model edit takes the model check back with the model, whatever a newer check said", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, holdProbe }) => {
    await root.services.connection.update({ principal, connectionId: encoder.id, patch: { modelCheck: "listed" } });
    const original = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(original.modelCheck).toBe("listed");

    const { probeOpen, release } = holdProbe();
    const refused = root.services.connection.update({ principal, connectionId: encoder.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } });
    const outcome = expect(refused).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await probeOpen;
    // The editor's answer for the model the row now holds, which the refusal takes away.
    const landed = await root.services.connection.update({ principal, connectionId: encoder.id, patch: { modelCheck: "unlisted" } });
    expect(landed).toMatchObject({ model: CORPUS_ALTERNATE_EMBED_MODEL, modelCheck: "unlisted" });

    release();
    await outcome;
    await root.settleBackground();

    const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
    expect(settled).toMatchObject({ model: original.model, modelCheck: "listed" });
  });
});

test("a refused role binding still refuses when the row it started from was removed", async () => {
  await withStagedEncoder(async ({ root, principal, encoder, holdProbe }) => {
    const alternate = await seedEmbeddingConnection(root, principal, { model: CORPUS_ALTERNATE_EMBED_MODEL, input: ["text", "image"] });
    const imageRole = async (): Promise<string | null | undefined> =>
      (await root.services.connection.listBindings({ signal: new AbortController().signal, principal })).find(({ task }) => task === "imageEmbed")?.binding
        ?.connectionId;
    expect(await imageRole()).toBe(encoder.id);

    const { probeOpen, release } = holdProbe();
    const refused = root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: alternate.id });
    const outcome = expect(refused).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
    await probeOpen;
    // Control: the refused binding is landed, and the row it started from backs no vector role, so its removal is not queued.
    expect(await imageRole()).toBe(alternate.id);
    await root.services.connection.remove({ principal, connectionId: encoder.id });

    release();
    await outcome;
    await root.settleBackground();

    expect(await imageRole()).toBeNull();
  });
});
