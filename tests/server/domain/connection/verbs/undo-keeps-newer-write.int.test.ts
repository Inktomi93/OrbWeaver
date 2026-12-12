// A refused embedder edit is undone column by column: a column a newer write changed while the probe was open keeps
// the newer value, and the columns the newer write left alone go back. A label edit moves no vector space, so it is
// written at once and can land inside another edit's probe.
// @subject packages/server/src/domain/connection/persistence/connections.ts

import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { readSeedAvatar, SEED_MANIFEST } from "@orb/default-content";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const EMBEDDINGS_PATH = "/v1/embeddings";
const embeddingRequestSchema = z.looseObject({ model: z.string() });

test("a refused model edit goes back while a label written during its probe stays", async () => {
  const probeOpen = Promise.withResolvers<undefined>();
  const probeRelease = Promise.withResolvers<undefined>();
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller repairs the orbital loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({
    // The alternate encoder's probe is held until the case releases it, then answers with no vector: the refusal.
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname === EMBEDDINGS_PATH) {
        const { model } = embeddingRequestSchema.parse(JSON.parse(await request.clone().text()));
        if (model === CORPUS_ALTERNATE_EMBED_MODEL) {
          probeOpen.resolve(undefined);
          await probeRelease.promise;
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

  // The first image write creates the owner's image target, so a later model edit is a move that must be probed.
  const handle = SEED_MANIFEST.flatMap((item) => (item.kind === "character" ? [item.handle] : []))[0];
  const avatar = handle === undefined ? null : await readSeedAvatar(handle);
  if (avatar === null) {
    throw new Error("the shipped content carries no avatar for this case");
  }
  await root.app.assets.store({ automationDepth: 0, principal, ...avatar, kind: "avatar" });
  await root.settleBackground();

  const original = await root.services.connection.get({ principal, connectionId: encoder.id });
  const refusedEdit = root.services.connection.update({
    principal,
    connectionId: encoder.id,
    patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Refused label" },
  });
  const outcome = expect(refusedEdit).rejects.toMatchObject({ code: CONNECTION_OP_CODES.embedUnreachable });
  await probeOpen.promise;
  const newer = await root.services.connection.update({ principal, connectionId: encoder.id, patch: { label: "Newer label" } });
  // Control: the interleave happened. The refused edit's model is landed, and the newer label replaced its label.
  expect(newer).toMatchObject({ model: CORPUS_ALTERNATE_EMBED_MODEL, label: "Newer label" });

  probeRelease.resolve(undefined);
  await outcome;
  await root.settleBackground();

  const settled = await root.services.connection.get({ principal, connectionId: encoder.id });
  expect(settled.model).toBe(original.model);
  expect(settled.label).toBe("Newer label");
});
