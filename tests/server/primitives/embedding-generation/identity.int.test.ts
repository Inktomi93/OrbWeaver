// @subject packages/server/src/primitives/embedding-generation/index.ts
// The generation id names the CONCRETE ENCODER that produced a vector, so it hashes exactly the facts that define
// the vector space. Whether a leaf is a guess, and the input/batch limits, say how much text a request may carry and
// how sure the read is, not what geometry the reply lands in: reading the same OpenRouter embedder with a warm
// catalogue and again after a failed refresh must mint the SAME id, or every cold read queues a reindex of a library
// nothing moved. A real space change still mints a new id.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { EMBEDDING_TASKS } from "@orb/contracts/embeddings";
import type { Principal } from "@orb/contracts/identity";
import type { Capability, EndpointFeatures } from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
  declaredCapabilitySchema,
  declaredRouteKeysOf,
  EMBEDDING_FLOOR,
  embedDtypeOf,
  embedSpaceOf,
  endpointFeaturesSchema,
  isGuessed,
  leafAt,
  providerDialect,
} from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { connectionFingerprint, generationIdOf, storedGenerationServes, vectorSpaceFingerprint } from "#server/primitives/embedding-generation/index.ts";

type EmbeddingCapability = Extract<Capability, { readonly kind: "embedding" }>["embedding"];

const STATED: EmbeddingCapability = {
  dims: 1024,
  mrl: false,
  maxInputTokens: 32_768,
  input: ["text"],
  output: ["vector"],
  instructionAware: false,
};

/** The connection the id is minted for: one fixed encoder, whose capability varies per arm. */
const CONNECTION = {
  connectionId: "conn_fixture",
  providerId: "openrouter",
  model: "vendor/embedding-model",
  api: null,
  wire: "openai-compat",
  baseUrl: "https://openrouter.ai/api/v1",
  features: {},
  extras: {},
  transport: null,
} as const;

function capabilityOf(patch: Partial<EmbeddingCapability> = {}): Capability {
  return { kind: "embedding", embedding: { ...STATED, ...patch } };
}

function idOfCapability(capability: Capability): string {
  return generationIdOf({
    ownerId: "owner_fixture",
    task: "embed",
    via: "embed",
    connection: { ...CONNECTION, capability },
    space: "vendor/embedding-model",
  });
}

test("the request limits a cold catalogue changes do not move the generation id", () => {
  const stated = idOfCapability(capabilityOf());
  // The pair a warm → cold catalogue read produces: the window falls to the floor and a batch bound appears. Neither
  // changes a vector.
  const estimated = idOfCapability(capabilityOf({ ...EMBEDDING_FLOOR, dims: STATED.dims, maxBatchInputs: 64, input: ["text"], output: ["vector"] }));
  expect(estimated).toBe(stated);
});

test("a fact that changes the vector space moves the generation id", () => {
  const stated = idOfCapability(capabilityOf());
  const moved: readonly [string, Partial<EmbeddingCapability>][] = [
    ["width", { dims: 768 }],
    ["precision", { dtype: "q8" }],
    ["input modalities", { input: ["text", "image"] }],
    ["instruction prefix", { instructionAware: true }],
    ["text encoding recipe", { localTextEncoding: { version: 1, maxTokens: 512, pooling: "mean-normalized" } }],
    ["prompt scaffold", { promptScaffold: "chatml" }],
    ["retrieval task types", { retrievalTaskType: true }],
    ["matryoshka", { mrl: true }],
  ];
  for (const [fact, patch] of moved) {
    expect(idOfCapability(capabilityOf(patch)), `${fact} must mint a new generation`).not.toBe(stated);
  }
});

const OPENROUTER = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === "openrouter");
const EMBEDDING_MODEL = "vendor/embedding-model";
const CONTEXT_LENGTH = 32_768;
const KEY = "synthetic-openrouter-key";
const EMBEDDING_ID = 1024;

function openRouter(): NonNullable<typeof OPENROUTER> {
  if (OPENROUTER === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  return OPENROUTER;
}

/** OpenRouter's catalog host while `up`: the chat spine and the rerank list answer empty, the embedding list answers
 *  the one row this case needs, with the window it states. `up` false is the host refusing every list. */
function catalogHost(up: () => boolean): typeof fetch {
  return (input, init) => {
    if (!up()) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    const kind = new URL(new Request(input, init).url).searchParams.get("output_modalities");
    const data =
      kind === "embeddings"
        ? [
            {
              id: EMBEDDING_MODEL,
              ["context_length"]: CONTEXT_LENGTH,
              architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["embeddings"] },
            },
          ]
        : [];
    return Promise.resolve(Response.json({ data }));
  };
}

async function resolveEmbed(root: ServerTestHarness, principal: Principal, connectionId: UserConnectionId): Promise<Resolved> {
  const { resolved } = await root.app.runtime.resolve({ reach: "full", principal, task: "embed", connectionId, signal: new AbortController().signal });
  return resolved;
}

function windowGuessed(resolved: Resolved): boolean | undefined {
  return resolved.facts.kind === "embedding" ? isGuessed(leafAt(resolved.facts.leaves, ["maxInputTokens"])) : undefined;
}

function generationOfSnapshot(root: ServerTestHarness, connection: Resolved): string {
  return generationIdOf({
    ownerId: root.ownerId,
    task: "embed",
    via: "embed",
    connection,
    space: embedSpaceOf(connection.model, embedDtypeOf(connection.capability)),
  });
}

test("the same OpenRouter embedder mints one generation id cold and warm", async () => {
  // Cold first: the mirror keeps its last good snapshot through a failed refresh, so only a catalogue that was never
  // read leaves the window to the floor.
  let up = false;
  const host = catalogHost(() => up);
  await using root = await createServerHarness({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch: host,
    networkExecution: { fetch: host, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const principal = await root.principalFor(root.ownerId);
  const provider = openRouter();
  const credential = await root.services.credentials.add({ principal, provider: provider.id, key: KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: provider.id,
    credentialId: credential.id,
    baseUrl: null,
    model: EMBEDDING_MODEL,
    // The width is the deployment's statement; the window is left to the catalogue so the cold/warm pair can differ.
    declared: { kind: "embedding", embedding: { dims: EMBEDDING_ID } },
    allowBackground: true,
  });

  const cold = await resolveEmbed(root, principal, row.id);
  const coldCapability = cold.capability.kind === "embedding" ? cold.capability.embedding : null;
  // Positive control: the cold read fell back to the floor's guess, so the pair is not trivially equal.
  expect(coldCapability).toMatchObject({ maxInputTokens: EMBEDDING_FLOOR.maxInputTokens });
  expect(windowGuessed(cold)).toBe(true);

  up = true;
  await root.services.connection.refreshCatalog({ providerId: provider.id });
  const warm = await resolveEmbed(root, principal, row.id);
  const warmCapability = warm.capability.kind === "embedding" ? warm.capability.embedding : null;
  // Positive control: the catalogue's window won the fold, so this arm really read the warm mirror.
  expect(warmCapability).toMatchObject({ maxInputTokens: CONTEXT_LENGTH });
  expect(windowGuessed(warm)).toBe(false);

  expect(generationOfSnapshot(root, cold)).toBe(generationOfSnapshot(root, warm));
});

// Identities minted before the space facts moved onto the leaf set. A change that shifts one re-indexes a stored
// library, so the literals are the contract: reproduce them from the stored connection shape, never recompute them.
interface StoredEncoder {
  readonly name: string;
  readonly connection: { readonly providerId: string; readonly model: string; readonly baseUrl: string | null; readonly wire?: string };
  readonly embedding: EmbeddingCapability;
  readonly space: string;
  readonly fingerprint: string;
  readonly vectorSpace: string;
  readonly generation: string;
}

const STORED_ENCODERS: readonly StoredEncoder[] = [
  {
    name: "a hosted OpenAI embedder at its native width",
    connection: { providerId: "openai", model: "text-embedding-3-small", baseUrl: "https://api.openai.com/v1" },
    embedding: { dims: 1536, mrl: true, maxInputTokens: 8191, input: ["text"], output: ["vector"], instructionAware: false },
    space: "text-embedding-3-small",
    fingerprint: "7008423e131a6775ead39e3f674a34839f2e42b2e96cc120b6f2df81982a429c",
    vectorSpace: "daec45f150da2749f34cf462c16ce46d07f84cd4d80ba2f8abffe6027bed5dff",
    generation: "4fd9cbd05c7202c0d115489248f01e983bc31c9c301bdae7708b2f8222cdd832",
  },
  {
    name: "a self-hosted instruction-aware embedder with a scaffold and a precision",
    connection: { providerId: "vllm", model: "Qwen/Qwen3-VL-Embedding-2B", baseUrl: "http://127.0.0.1:8704/v1" },
    embedding: {
      dims: 2048,
      mrl: true,
      maxInputTokens: 32_768,
      maxBatchInputs: 64,
      input: ["text", "image"],
      output: ["vector"],
      instructionAware: true,
      dtype: "fp16",
      promptScaffold: "chatml",
    },
    space: "Qwen/Qwen3-VL-Embedding-2B@fp16",
    fingerprint: "d795577946cd24932d5b56e18ea155eafde6a5c3476355ffc1ff27ee9ddb44a6",
    vectorSpace: "43e258f862c67ea6a0119ec85ccba1d099b646272abc95c93001810a8928880b",
    generation: "00ddaeeda143903354c1c770d7f1c38ffab0b764e254bcdad522d28ecd3193bb",
  },
  {
    name: "the same encoder read cold, its window at the floor and no batch bound",
    connection: { providerId: "vllm", model: "Qwen/Qwen3-VL-Embedding-2B", baseUrl: "http://127.0.0.1:8704/v1" },
    embedding: {
      dims: 2048,
      mrl: true,
      maxInputTokens: 512,
      input: ["text", "image"],
      output: ["vector"],
      instructionAware: true,
      dtype: "fp16",
      promptScaffold: "chatml",
    },
    space: "Qwen/Qwen3-VL-Embedding-2B@fp16",
    fingerprint: "d795577946cd24932d5b56e18ea155eafde6a5c3476355ffc1ff27ee9ddb44a6",
    vectorSpace: "43e258f862c67ea6a0119ec85ccba1d099b646272abc95c93001810a8928880b",
    generation: "00ddaeeda143903354c1c770d7f1c38ffab0b764e254bcdad522d28ecd3193bb",
  },
  {
    name: "a Gemini embedder with retrieval task types",
    connection: { providerId: "google", model: "gemini-embedding-001", wire: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta" },
    embedding: {
      dims: 3072,
      mrl: true,
      maxInputTokens: 2048,
      input: ["text"],
      output: ["vector"],
      instructionAware: false,
      promptScaffold: "gemini-retrieval",
      retrievalTaskType: true,
    },
    space: "gemini-embedding-001",
    fingerprint: "d74733981f3b43b7780f5f14463817ebbf8aa95f9daa2f46c8fbe40aeff32b3e",
    vectorSpace: "e85bf13ca00095fcb9e65c1d4c56cfc0f595b97686420ca3609ec42c18c96729",
    generation: "61df03f06e95799f46cb351aa621c4c7e877227ebca92108ff2ac0407e1e40e5",
  },
  {
    name: "the local text encoder with its encoding recipe",
    connection: { providerId: "local", model: "Xenova/bge-small-en-v1.5", baseUrl: null },
    embedding: {
      dims: 384,
      mrl: false,
      maxInputTokens: 512,
      input: ["text"],
      output: ["vector"],
      instructionAware: false,
      dtype: "q8",
      localTextEncoding: { version: 1, maxTokens: 512, pooling: "mean-normalized" },
    },
    space: "Xenova/bge-small-en-v1.5@q8",
    fingerprint: "d36f531735fcd6a5940ff4132445444c47cf0040f5a4ccb74904fed9e53fb3d1",
    vectorSpace: "9715c9553f347009cd4f87387dc05c9398f60f3d0f3d5df4888b42481a089d0c",
    generation: "48541e666652566a0792c6cb40d5eb3743c757fb4b0a0752edbaf5f6c453393b",
  },
];

// What a connection declares: the model's own facts, a server-level image route, or a price on every route it speaks.
interface Declaration {
  readonly embedding: Partial<EmbeddingCapability>;
  readonly imageEmbedApi?: EndpointFeatures["imageEmbedApi"];
  readonly price?: { readonly inputPerMTok: number; readonly outputPerMTok: number };
}

type PinnedConnection = Awaited<ReturnType<ServerTestHarness["app"]["embeddings"]["resolveGeneration"]>>["connection"];

/** The connection snapshot the embeddings service resolves for the owner's binding and its space: the input a stored
 *  generation's fingerprint is hashed over. Resolving the connection by id through the runtime answers another shape. */
async function productionGeneration(
  providerId: string,
  model: string,
  declaration: Declaration,
): Promise<{ readonly resolved: PinnedConnection; readonly space: string }> {
  const refused: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
  await using root = await createServerHarness({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch: refused,
    networkExecution: { fetch: refused, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: KEY });
  const provider = root.app.runtime.providers.registry.get(providerId, root.ownerId);
  if (provider === undefined) {
    throw new Error(`the production graph registers no ${providerId} provider`);
  }
  const { embedding, imageEmbedApi, price } = declaration;
  const declared = declaredCapabilitySchema.parse({
    kind: "embedding",
    embedding,
    ...(imageEmbedApi === undefined ? {} : { server: { imageEmbedApi } }),
    ...(price === undefined ? {} : { routes: declaredRouteKeysOf(provider).map((route) => ({ route, features: { pricing: price } })) }),
  });
  const row = await root.services.connection.create({
    principal,
    providerId,
    credentialId: credential.id,
    baseUrl: null,
    model,
    declared,
    allowBackground: true,
  });
  await (await root.internalCallerFor(root.ownerId)).connection.setBinding({ task: "embed", connectionId: row.id });
  const { connection: resolved, space } = await root.app.embeddings.resolveGeneration(root.ownerId, "embed");
  return { resolved, space };
}

// Built-in rows, every space-defining leaf declared so no catalog read can move one. `storedWithWholeFeatures` is the
// fingerprint the generation row held after the code at c5033fc40b, before the identity narrowed, indexed under this
// declaration: it came from that commit's own resolve and generation write in a scratch worktree, never from the code
// under test. `narrowed` is the one the generation mints now. Every row gained something since: NanoGPT's text embedders
// their image route, the Gemini embedder its price. The old identity held neither, so all four stay their owners' generations.
interface ResolvedEncoder {
  readonly providerId: string;
  readonly model: string;
  readonly declared: Partial<EmbeddingCapability>;
  readonly storedWithWholeFeatures: string;
  readonly narrowed: string;
}

const TEXT_ONLY = { mrl: false, output: ["vector"], instructionAware: false } as const satisfies Partial<EmbeddingCapability>;

const RESOLVED_ENCODERS: readonly ResolvedEncoder[] = [
  {
    providerId: "nanogpt",
    model: "qwen/qwen3-embedding-8b",
    declared: { ...TEXT_ONLY, dims: 4096, input: ["text"] },
    storedWithWholeFeatures: "6f9c27359796a0f9eb9aa1d468f9c2782cb6001040f9abcd9dbc9e89fea1963d",
    narrowed: "fb9e6e2586804bd3837ddde455494f4473acca0b3e327aae775f66ce0f33c92f",
  },
  {
    providerId: "google",
    model: "gemini-embedding-001",
    declared: { ...TEXT_ONLY, dims: 3072, input: ["text"] },
    storedWithWholeFeatures: "a39fecce2c7482c94eb26a0a7b04376ef3a9a32fdd754735c10d60b238d5d0a5",
    narrowed: "0a09175408019d430a0ed35fdd7069399766353fa36df6b56c033dd37e83ac99",
  },
  {
    providerId: "nanogpt",
    model: "cohere/embed-5-fast",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "b7ea3a49cfc749288d46157bb8257251d118d5e1170b5aae8c2a204087a686da",
    narrowed: "6caae1ac2c073ef77e3e833ad0530ee7e309a5d6b27646e2cca5ee6d99a7a3c4",
  },
  {
    providerId: "nanogpt",
    model: "nvidia/Nemotron-3.5-Embed-1B-BF16",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "edf659542c4233fffc32637e5f61e4ab08c7cbc0cde5ca4d4a703bac117d2c72",
    narrowed: "2c89c659017da3aa25930711178d0029f4c084e257db160013b31d27345e6dde",
  },
];

test.each(RESOLVED_ENCODERS)(
  "the built-in $providerId row's $model generation stored before the narrowing is served",
  async ({ providerId, model, declared, storedWithWholeFeatures, narrowed }) => {
    const { resolved, space } = await productionGeneration(providerId, model, { embedding: declared });
    expect(vectorSpaceFingerprint(resolved, "embed")).toBe(narrowed);
    const stored = { connectionId: resolved.connectionId, via: "embed", space } as const;
    expect(storedGenerationServes({ ...stored, fingerprint: storedWithWholeFeatures }, { connection: resolved, via: "embed", space })).toBe("whole-features");
    // A generation another connection row stored is never this one's, whatever its fingerprint.
    expect(storedGenerationServes({ ...stored, connectionId: "conn_other", fingerprint: narrowed }, { connection: resolved, via: "embed", space })).toBeNull();
  },
);

// A Gemini library whose owner declared the embedder's price before the identity narrowed. The fingerprint is the one the
// generation row held after the code at c5033fc40b indexed under this same declaration (the whole resolved features
// hashed). The price was the user's own then, so the built-in rows' later price changes nothing about it.
const DECLARED_GEMINI_PRICE = { inputPerMTok: 0.15, outputPerMTok: 0 };
const GEMINI_STORED_UNDER_DECLARED_PRICE = "d59ae935ff9fd853d4822f3d10551a6e68dda411b037a84997081ee7db7d1536";
const GEMINI_EMBEDDING: Partial<EmbeddingCapability> = { dims: 3072, mrl: false, input: ["text"], output: ["vector"], instructionAware: false };

test("a Gemini library stored before the narrowing under a price the user declared is served, and a different price is another encoder", async () => {
  const { resolved, space } = await productionGeneration("google", "gemini-embedding-001", { embedding: GEMINI_EMBEDDING, price: DECLARED_GEMINI_PRICE });
  const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint: GEMINI_STORED_UNDER_DECLARED_PRICE } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("whole-features");
  // The control: the same library read under another declared price was hashed with that price, so this fingerprint is not its own.
  const other = await productionGeneration("google", "gemini-embedding-001", {
    embedding: GEMINI_EMBEDDING,
    price: { ...DECLARED_GEMINI_PRICE, inputPerMTok: 0.16 },
  });
  expect(
    storedGenerationServes({ ...stored, connectionId: other.resolved.connectionId }, { connection: other.resolved, via: "embed", space: other.space }),
  ).toBeNull();
});

const SAMPLE_PRICE = { inputPerMTok: 0.02, outputPerMTok: 0 };

test("a feature that defines no vector space, or a price, leaves the identity where it was, and the image route moves only the image space", () => {
  const capability = capabilityOf({ input: ["text", "image"] });
  const base = { ...CONNECTION, capability };
  const ids = (features: Readonly<Record<string, unknown>>, via: EmbeddingTask): readonly string[] => {
    const connection = { ...base, features };
    return [
      connectionFingerprint(connection, via),
      vectorSpaceFingerprint(connection, via),
      generationIdOf({ ownerId: "owner_fixture", task: via, via, connection, space: CONNECTION.model }),
    ];
  };
  const vllmRoute = endpointFeaturesSchema.parse({ imageEmbedApi: "vllm-messages" });
  const itemsRoute = endpointFeaturesSchema.parse({ imageEmbedApi: "embedding-items" });
  for (const via of EMBEDDING_TASKS) {
    const stated = ids(vllmRoute, via);
    expect(ids({ ...vllmRoute, ...endpointFeaturesSchema.parse({ forbiddenIsNotCredentialVerdict: true, keyCheckPath: "/models" }) }, via)).toEqual(stated);
    expect(ids({ ...vllmRoute, ...endpointFeaturesSchema.parse({ pricing: SAMPLE_PRICE }) }, via)).toEqual(stated);
  }
  // A text library never sends an image, so the image route leaves its space where it was.
  expect(ids(itemsRoute, "embed")).toEqual(ids(vllmRoute, "embed"));
  // The control: the image space reads the route, so another image request body names another space.
  expect(ids(itemsRoute, "imageEmbed")).not.toContain(ids(vllmRoute, "imageEmbed")[0]);
});

// A NanoGPT text generation stored before the narrowing, as the code at c5033fc40b wrote it for this declaration: the row as it
// was, which stated no image route, and a user's own server-level image route, either value the schema allowed. Each hashed
// a feature set the narrowed fingerprint no longer holds, so only the old-fingerprint recompute can accept them. The row
// now states `embedding-items` itself, which the first never held; the user's route was always in the hash.
const NANOGPT_TEXT_EMBEDDING: Partial<EmbeddingCapability> = {
  dims: 2048,
  mrl: false,
  maxInputTokens: 8192,
  input: ["text"],
  output: ["vector"],
  instructionAware: false,
};

test.for([
  { declared: "no image route", imageEmbedApi: undefined, storedWithWholeFeatures: "6ca3276eba1ff1c776ef70121b06fd367d083a596c740674f035844741ef2ce3" },
  {
    declared: "embedding-items",
    imageEmbedApi: "embedding-items",
    storedWithWholeFeatures: "2f34f5e761b9d8fdf1d32f7ce87c7452456d3369afc466d80725f3da46e99b0d",
  },
  { declared: "vllm-messages", imageEmbedApi: "vllm-messages", storedWithWholeFeatures: "1e2d5b2f03b29ad4c548de0e5d067bd5fb299d054c8465bb57145d32479de478" },
] as const)("a NanoGPT text generation stored before the narrowing under $declared is served", async ({ imageEmbedApi, storedWithWholeFeatures }) => {
  const { resolved, space } = await productionGeneration("nanogpt", "cohere/embed-5-fast", {
    embedding: NANOGPT_TEXT_EMBEDDING,
    ...(imageEmbedApi === undefined ? {} : { imageEmbedApi }),
  });
  const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint: storedWithWholeFeatures } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("whole-features");
});

test.each(STORED_ENCODERS)("the identity of $name is the one already stored", ({ connection, embedding, space, fingerprint, vectorSpace, generation }) => {
  const identity = { ...CONNECTION, ...connection, capability: { kind: "embedding", embedding } satisfies Capability };
  expect({
    fingerprint: connectionFingerprint(identity, "embed"),
    vectorSpace: vectorSpaceFingerprint(identity, "embed"),
    generation: generationIdOf({ ownerId: "owner_fixture", task: "embed", via: "embed", connection: identity, space }),
  }).toStrictEqual({ fingerprint, vectorSpace, generation });
});
