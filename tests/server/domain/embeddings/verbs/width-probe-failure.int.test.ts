// A re-point whose new image encoder answers the width probe with no vector is refused, and the failure leaves one
// warning record that names the model: the inference backend refuses the empty answer before the probe reads a vector,
// and the re-point logs that refusal once.
// @subject packages/server/src/domain/embeddings/persistence/generation.ts
// @subject packages/server/src/domain/embeddings/verbs/sync-target-generations.ts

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

const LOG_SCAN_LIMIT = 2000;
const EMBEDDINGS_PATH = "/v1/embeddings";
const PROVIDER_RESOLVE_EVENT = "provider.resolve-warning";
const logRecordSchema = z.looseObject({ level: z.string(), event: z.string().optional(), lens: z.string().optional(), model: z.string().optional() });
const embeddingRequestSchema = z.looseObject({ model: z.string() });

test("a re-pointed image encoder that answers the width probe with no vector is refused and logged once", async () => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller repairs the orbital loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({
    logLevel: "warn",
    // The alternate encoder's server returns an embeddings list with no item, the empty answer a probe must not accept.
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
  await seedCorpusConnections(root, principal);
  await root.services.settings.updateAppSettings({ principal, partial: { corpusAutoindex: true } });
  const joint = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL, input: ["text", "image"] });
  await root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: joint.id });

  // The first image write creates the owner's image target, so the next binding is a move that must be probed.
  const handle = SEED_MANIFEST.flatMap((item) => (item.kind === "character" ? [item.handle] : []))[0];
  const avatar = handle === undefined ? null : await readSeedAvatar(handle);
  if (avatar === null) {
    throw new Error("the shipped content carries no avatar for this case");
  }
  await root.app.assets.store({ automationDepth: 0, principal, ...avatar, kind: "avatar" });
  await root.settleBackground();

  const alternate = await seedEmbeddingConnection(root, principal, { model: CORPUS_ALTERNATE_EMBED_MODEL, input: ["text", "image"] });
  await expect(root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: alternate.id })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.embedUnreachable,
  });
  await root.settleBackground();
  // The refused write was undone: the image role still points at the encoder it had.
  const bindings = await root.services.connection.listBindings({ signal: new AbortController().signal, principal });
  expect(bindings.flatMap(({ binding }) => (binding?.task === "imageEmbed" ? [binding.connectionId] : []))).toEqual([joint.id]);

  // Provider resolution warnings are their own events; what is left is what the failed probe wrote.
  const probeRecords = root.observability
    .logLines(LOG_SCAN_LIMIT)
    .map((line) => logRecordSchema.parse(JSON.parse(line)))
    .filter((record) => record.level === "warn" && record.event !== PROVIDER_RESOLVE_EVENT);
  expect(probeRecords).toHaveLength(1);
  // The inference backend refuses the empty list by name before the probe sees a vector, so the one warn is the re-point's own.
  expect(probeRecords[0]).toMatchObject({
    msg: expect.stringContaining("width probe got no answer"),
    err: { message: expect.stringContaining(`${CORPUS_ALTERNATE_EMBED_MODEL}): embedding count does not match the inputs`) },
  });

  // The same refusal on a row edit: the model patch is undone, and the row reads back as it was.
  await expect(root.services.connection.update({ principal, connectionId: joint.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.embedUnreachable,
  });
  await root.settleBackground();
  expect((await root.services.connection.get({ principal, connectionId: joint.id })).model).toBe(CORPUS_EMBED_MODEL);

  // And on use-for-everything: every task it moved goes back, so the bindings read as they did before the call.
  const boundTasks = async (): Promise<Record<string, string | null>> =>
    Object.fromEntries(
      (await root.services.connection.listBindings({ signal: new AbortController().signal, principal })).flatMap(({ task, binding }) => [
        [task, binding?.connectionId ?? null],
      ]),
    );
  const before = await boundTasks();
  await expect(root.services.connection.useForEverything({ principal, connectionId: alternate.id })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.embedUnreachable,
  });
  await root.settleBackground();
  expect(await boundTasks()).toEqual(before);
});
