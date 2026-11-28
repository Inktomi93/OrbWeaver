// @subject packages/server/src/foundation/observability/debug/routes.ts
// @subject packages/server/src/foundation/observability/debug/inspect/inspect-chat.ts
// @subject packages/server/src/foundation/observability/debug/inspect/stamps.ts
// The diagnostic stamps no product read uses reach the operator through the debug door: each state is made by the
// production verb that writes it (a peer replica's turn, a plugin install, an embedding sweep), then read over HTTP
// behind the debug token.
import { createCharacterSchema } from "@orb/contracts/character";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_UI_ASSETS_DIR, pluginManifestSchema } from "@orb/contracts/plugin";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  createServerHarness,
  makeAssetBytes,
  makePluginBundle,
  seedCorpusConnections,
  seedInstalledPlugin,
  seedPeerLease,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const DEBUG_TOKEN = "stamp-probe-debug-token";
const PEER_HOLDER = "peer-replica";
const PLUGIN_SLUG = "stamp-witness";
const COVER_PATH = `${PLUGIN_UI_ASSETS_DIR}cover.png`;

// A read names only the fields it checks; the route's own row shape is what the cases pin.
const lockRead = z.object({ found: z.literal(true), lock: z.strictObject({ holder: z.string(), acquiredAt: z.number(), expiresAt: z.number() }).nullable() });
const assetLinksRead = z.object({
  count: z.number(),
  assets: z.array(
    z.strictObject({ pluginId: typeIdSchema(ID_PREFIX.plugin), assetId: typeIdSchema(ID_PREFIX.asset), bundlePath: z.string(), fetchedAt: z.number() }),
  ),
});
const embedRead = z.object({
  generations: z.array(
    z.strictObject({
      id: brandedId("EmbedGenerationId"),
      ownerId: brandedId("UserId"),
      task: z.string(),
      via: z.string(),
      connectionId: typeIdSchema(ID_PREFIX.userConnection).nullable(),
      connectionRef: z.string(),
      space: z.string(),
    }),
  ),
  spaceState: z.array(
    z.strictObject({
      ownerId: brandedId("UserId"),
      scope: z.string(),
      activeGenerationId: brandedId("EmbedGenerationId").nullable(),
      candidateGenerationId: brandedId("EmbedGenerationId").nullable(),
      candidateEpoch: z.number().nullable(),
      completedAt: z.number().nullable(),
    }),
  ),
});

async function debugRead<T>(
  root: { readonly http: { readonly request: (path: string, init: RequestInit) => Promise<Response> | Response } },
  path: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await root.http.request(path, { headers: { "x-debug-token": DEBUG_TOKEN } });
  expect(response.status, path).toBe(200);
  return schema.parse(await response.json());
}

test("the chat inspection shows the turn lease a peer replica holds, and none once it lets go", async () => {
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: { debugToken: DEBUG_TOKEN },
    providerFetch: () => Promise.reject(new Error("no provider is dialled by an inspection")),
  });
  const voice = h.characters[0];
  if (voice === undefined) {
    throw new Error("the chat room has no voice for the peer replica");
  }
  const path = `/api/_debug/db/chat/${h.chatId}`;
  expect((await debugRead(h.root, path, lockRead)).lock).toBeNull();

  await using peer = await seedPeerLease(h.root, { chatId: h.chatId, characterId: voice.id, hostUserId: h.owner.userId, holder: PEER_HOLDER });
  const held = (await debugRead(h.root, path, lockRead)).lock;
  expect(held).toMatchObject({ holder: PEER_HOLDER, acquiredAt: h.root.clock.now() });
  expect(held?.expiresAt).toBeGreaterThan(h.root.clock.now());

  await peer.letGo();
  expect((await debugRead(h.root, path, lockRead)).lock).toBeNull();
});

test("the plugin assets probe shows when each retained bundle asset link was unpacked, narrowed by plugin", async () => {
  await using root = await createServerHarness({ debugToken: DEBUG_TOKEN });
  const principal = await root.principalFor(root.ownerId);
  const manifest = pluginManifestSchema.parse({
    id: PLUGIN_SLUG,
    name: "Stamp witness",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Ships one cover image.",
    capabilities: [],
  });
  const bundle = makePluginBundle(manifest, "orb.host(1);", FROZEN_AT_MS, { [COVER_PATH]: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)) });
  const installed = await seedInstalledPlugin(root, { caller: principal, bundle, grant: [] });

  const all = await debugRead(root, "/api/_debug/db/plugin-assets", assetLinksRead);
  expect(all.assets).toEqual([{ pluginId: installed.outcome.id, assetId: expect.any(String), bundlePath: COVER_PATH, fetchedAt: root.clock.now() }]);
  expect(all.count).toBe(1);

  const other = await debugRead(root, `/api/_debug/db/plugin-assets?pluginId=${root.idSource.typeId(ID_PREFIX.plugin)}`, assetLinksRead);
  expect(other).toEqual({ count: 0, assets: [] });
});

test("the embeddings probe shows each generation's connection provenance and each scope's completion stamp", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: [...CORPUS_EMBEDDING_VECTOR],
    chatText: "The traveller repairs the loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({ debugToken: DEBUG_TOKEN, providerFetch: corpus.execute });
  const owner = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, owner);
  await root.services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ handle: "stamp-card", name: "Stamp card", description: "A card the sweep embeds." }),
  });
  expect(await debugRead(root, "/api/_debug/db/embeddings", embedRead)).toEqual({ generations: [], spaceState: [] });

  await root.app.embeddings.embedCorpus({ ownerId: owner.userId, force: true, signal: new AbortController().signal });
  await root.settleBackground();

  const report = await debugRead(root, `/api/_debug/db/embeddings?ownerId=${owner.userId}`, embedRead);
  expect(report.generations.length).toBeGreaterThan(0);
  for (const generation of report.generations) {
    expect(generation.ownerId).toBe(owner.userId);
    // The reference is shown, never resolved: it equals the live connection id while that connection exists.
    expect(generation.connectionRef).toBe(generation.connectionId);
  }
  const cards = report.spaceState.find((row) => row.scope === "cards");
  expect(cards).toMatchObject({ ownerId: owner.userId, completedAt: root.clock.now() });
  expect(report.generations.map(({ id }) => id)).toContain(cards?.candidateGenerationId);
  expect(cards?.candidateEpoch).toBe(1);

  const foreign = await debugRead(root, `/api/_debug/db/embeddings?ownerId=${(await root.actor()).id}`, embedRead);
  expect(foreign).toEqual({ generations: [], spaceState: [] });
});
