// A refused first bind of a vector role is undone to no binding at all, never to an explicit none the user did not
// choose: the local-light seed fills a role with no binding and never overwrites a chosen none. A role holds no binding
// when the mint's binding writes failed, the state this suite plants directly.
// @subject packages/server/src/domain/connection/persistence/bindings.ts
// @subject packages/server/src/domain/connection/persistence/local-light-seed.ts

import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { connectionBindings } from "@orb/db";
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
  SECRET_BOX_TEST_KEY,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const EMBEDDINGS_PATH = "/v1/embeddings";
const embeddingRequestSchema = z.looseObject({ model: z.string() });

test("a refused first bind of the image role leaves it unbound, so the next seed run fills it", async () => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller repairs the orbital loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    // The alternate encoder's server answers every probe with no vector: the refusal.
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname === EMBEDDINGS_PATH) {
        const { model } = embeddingRequestSchema.parse(JSON.parse(await request.clone().text()));
        if (model === CORPUS_ALTERNATE_EMBED_MODEL) {
          return Response.json({ object: "list", model, data: [] });
        }
      }
      return await physical.execute(request);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const imageRole = async (): Promise<{ readonly bound: boolean; readonly connectionId: string | null }> => {
    const binding = (await root.services.connection.listBindings({ signal: new AbortController().signal, principal })).find(
      ({ task }) => task === "imageEmbed",
    )?.binding;
    return { bound: binding !== null && binding !== undefined, connectionId: binding?.connectionId ?? null };
  };
  const seeded = await imageRole();
  // Control: the mint's seed bound the role to its encoder row.
  expect(seeded.connectionId).not.toBeNull();
  await seedCorpusConnections(root, principal);
  await root.services.settings.updateAppSettings({ principal, partial: { corpusAutoindex: true } });

  // The first image write, on a reachable encoder, creates the owner's image target, so a later bind is probed.
  const encoder = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL, input: ["text", "image"] });
  await root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: encoder.id });
  const handle = SEED_MANIFEST.flatMap((item) => (item.kind === "character" ? [item.handle] : []))[0];
  const avatar = handle === undefined ? null : await readSeedAvatar(handle);
  if (avatar === null) {
    throw new Error("the shipped content carries no avatar for this case");
  }
  await root.app.assets.store({ automationDepth: 0, principal, ...avatar, kind: "avatar" });
  await root.settleBackground();

  await root.db.delete(connectionBindings).where(and(eq(connectionBindings.userId, root.ownerId), eq(connectionBindings.task, "imageEmbed")));
  expect(await imageRole()).toEqual({ bound: false, connectionId: null });

  const refusing = await seedEmbeddingConnection(root, principal, { model: CORPUS_ALTERNATE_EMBED_MODEL, input: ["text", "image"] });
  await expect(root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: refusing.id })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.embedUnreachable,
  });
  await root.settleBackground();
  expect(await imageRole()).toEqual({ bound: false, connectionId: null });

  await root.app.seedUserConnections(root.ownerId);
  expect(await imageRole()).toEqual({ bound: true, connectionId: seeded.connectionId });
});
