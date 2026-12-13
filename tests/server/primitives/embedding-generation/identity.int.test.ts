// @subject packages/server/src/primitives/embedding-generation/index.ts
// The generation id names the CONCRETE ENCODER that produced a vector, so it hashes exactly the facts that define
// the vector space. Whether a leaf is a guess, and the input/batch limits, say how much text a request may carry and
// how sure the read is, not what geometry the reply lands in: reading the same OpenRouter embedder with a warm
// catalogue and again after a failed refresh must mint the SAME id, or every cold read queues a reindex of a library
// nothing moved. A real space change still mints a new id.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { EMBEDDING_TASKS } from "@orb/contracts/embeddings";
import { ownFunderOf } from "@orb/contracts/identity";
import type { Capability, EmbeddingImageItem, EndpointFeatures } from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
  CUSTOM_OPENAI_PROVIDER_ID,
  DIALECT,
  declaredCapabilitySchema,
  declaredRouteKeysOf,
  EMBEDDING_FLOOR,
  endpointFeaturesSchema,
  isGuessed,
  leafAt,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerDialect,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import type { StoredGeneration } from "#server/primitives/embedding-generation/index.ts";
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
  providerId: OPENROUTER_PROVIDER_ID,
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

test("a leaf this build does not declare leaves the generation id where it was", () => {
  // A capability read from a row another build wrote can carry a leaf this build has no role for.
  const fromNewerBuild = { ...STATED, futureLeaf: true };
  expect(idOfCapability(capabilityOf(fromNewerBuild))).toBe(idOfCapability(capabilityOf()));
  // The control: a declared space leaf in the same position moves it.
  expect(idOfCapability(capabilityOf({ dtype: "q8" }))).not.toBe(idOfCapability(capabilityOf()));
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

const OPENROUTER = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === DIALECT.openrouter);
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

/** OpenRouter's host while `up`: the chat spine and the rerank list answer empty, the embedding list answers the one row
 *  this case needs, with the window it states, and an embed call answers a vector at the stated width, so a generation
 *  the cold read moved is proven and lands instead of failing its width probe. `up` false is the host refusing every call. */
function catalogHost(up: () => boolean): typeof fetch {
  return (input, init) => {
    if (!up()) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    const url = new URL(new Request(input, init).url);
    if (url.pathname.endsWith("/embeddings")) {
      return Promise.resolve(
        Response.json({
          data: [{ index: 0, embedding: new Array<number>(EMBEDDING_ID).fill(0.5) }],
          model: EMBEDDING_MODEL,
          usage: { ["prompt_tokens"]: 1, ["total_tokens"]: 1 },
        }),
      );
    }
    const kind = url.searchParams.get("output_modalities");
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

function windowGuessed(connection: PinnedConnection): boolean | undefined {
  return connection.facts.kind === "embedding" ? isGuessed(leafAt(connection.facts.leaves, ["maxInputTokens"])) : undefined;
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
  const principal = await root.requestPrincipalFor(root.ownerId);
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
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.setBinding({ task: "embed", connectionId: row.id });

  const cold = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  const coldCapability = cold.connection.capability.kind === "embedding" ? cold.connection.capability.embedding : null;
  // Positive control: the cold read fell back to the floor's guess, so the pair is not trivially equal.
  expect(coldCapability).toMatchObject({ maxInputTokens: EMBEDDING_FLOOR.maxInputTokens });
  expect(windowGuessed(cold.connection)).toBe(true);

  up = true;
  await root.services.connection.refreshCatalog({ providerId: provider.id });
  const warm = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  const warmCapability = warm.connection.capability.kind === "embedding" ? warm.connection.capability.embedding : null;
  // Positive control: the catalogue's window won the fold, so this arm really read the warm mirror.
  expect(warmCapability).toMatchObject({ maxInputTokens: CONTEXT_LENGTH });
  expect(windowGuessed(warm.connection)).toBe(false);

  expect(warm.id).toBe(cold.id);
});

// Identities of libraries already stored. A change that shifts one re-indexes a stored library, so the literals are
// stated values: never recompute them from the formula under test.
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
    connection: { providerId: OPENAI_PROVIDER_ID, model: "text-embedding-3-small", baseUrl: "https://api.openai.com/v1" },
    embedding: { dims: 1536, mrl: true, maxInputTokens: 8191, input: ["text"], output: ["vector"], instructionAware: false },
    space: "text-embedding-3-small",
    fingerprint: "7008423e131a6775ead39e3f674a34839f2e42b2e96cc120b6f2df81982a429c",
    vectorSpace: "daec45f150da2749f34cf462c16ce46d07f84cd4d80ba2f8abffe6027bed5dff",
    generation: "4fd9cbd05c7202c0d115489248f01e983bc31c9c301bdae7708b2f8222cdd832",
  },
  {
    name: "a self-hosted instruction-aware embedder with a scaffold and a precision",
    connection: { providerId: VLLM_PROVIDER_ID, model: "Qwen/Qwen3-VL-Embedding-2B", baseUrl: "http://127.0.0.1:8704/v1" },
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
    connection: { providerId: VLLM_PROVIDER_ID, model: "Qwen/Qwen3-VL-Embedding-2B", baseUrl: "http://127.0.0.1:8704/v1" },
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

// What a connection declares: the model's own facts, a server-level image route, or a price on every route it speaks. `baseUrl`
// names an endpoint the user points at; `seeded` reads the device's own connection the app seeds instead of creating one.
interface Declaration {
  readonly embedding: Partial<EmbeddingCapability>;
  readonly imageEmbedApi?: EndpointFeatures["imageEmbedApi"];
  readonly price?: { readonly inputPerMTok: number; readonly outputPerMTok: number };
  readonly baseUrl?: string;
  readonly seeded?: true;
  readonly via?: EmbeddingTask;
}

type PinnedConnection = Awaited<ReturnType<ServerTestHarness["app"]["embeddings"]["resolveGeneration"]>>["connection"];

/** The connection with some of its embedding leaves changed: a stand-in for an encoder that moved. */
function withEmbedding(connection: PinnedConnection, patch: Partial<EmbeddingCapability>): PinnedConnection {
  if (connection.capability.kind !== "embedding") {
    throw new Error("the connection resolved to a model that is no embedder");
  }
  return { ...connection, capability: { kind: "embedding", embedding: { ...connection.capability.embedding, ...patch } } };
}

/** The connection as it reads after a row gains a feature: a key neither legacy scheme held. */
function withPlantedRowFeature(connection: PinnedConnection): Omit<PinnedConnection, "features"> & { readonly features: Readonly<Record<string, unknown>> } {
  return { ...connection, features: { ...connection.features, plantedRowFeature: true } };
}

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
  const provider = root.app.runtime.providers.registry.get(providerId, root.ownerId);
  if (provider === undefined) {
    throw new Error(`the production graph registers no ${providerId} provider`);
  }
  const { embedding, imageEmbedApi, price, baseUrl, seeded, via = "embed" } = declaration;
  if (seeded === undefined) {
    const principal = await root.requestPrincipalFor(root.ownerId);
    const credential = baseUrl === undefined ? await root.services.credentials.add({ principal, provider: providerId, key: KEY }) : null;
    const declared = declaredCapabilitySchema.parse({
      kind: "embedding",
      embedding,
      ...(imageEmbedApi === undefined ? {} : { server: { imageEmbedApi } }),
      ...(price === undefined ? {} : { routes: declaredRouteKeysOf(provider).map((route) => ({ route, features: { pricing: price } })) }),
    });
    const row = await root.services.connection.create({
      principal,
      providerId,
      credentialId: credential === null ? null : credential.id,
      baseUrl: baseUrl ?? null,
      model,
      declared,
      allowBackground: true,
    });
    const caller = await root.internalCallerFor(root.ownerId);
    await caller.connection.setBinding({ task: "embed", connectionId: row.id });
    if (via === "imageEmbed") {
      await caller.connection.setBinding({ task: "imageEmbed", connectionId: row.id });
    }
  }
  const { connection: resolved, space } = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), via);
  return { resolved, space };
}

// Built-in rows, every space-defining leaf declared so no catalog read can move one. `storedWithWholeFeatures` is the
// fingerprint of the scheme that hashed every resolved feature beside the space facts, `storedByWholeCapability` the one of
// the scheme that hashed the whole capability, and `narrowed` the one the generation mints now; all are stated values.
// Every row now holds something the old schemes did not: NanoGPT's text embedders their image route, the Gemini embedder
// its price. So all four stay their owners' generations.
interface ResolvedEncoder {
  readonly providerId: string;
  readonly model: string;
  readonly declared: Partial<EmbeddingCapability>;
  readonly storedWithWholeFeatures: string;
  /** What the whole-capability scheme stored for this declaration. */
  readonly storedByWholeCapability: string;
  /** Whether that scheme's library is still this encoder: the Cohere and Nemotron rows now take image input, a real
   *  change of the space. */
  readonly wholeCapabilityServed: "legacy" | null;
  /** The embedding facts that scheme resolved for it, less its estimate mark: what the row said before it gained its image input. */
  readonly wholeCapabilityEmbedding: EmbeddingCapability;
  readonly narrowed: string;
}

const TEXT_ONLY = { mrl: false, output: ["vector"], instructionAware: false } as const satisfies Partial<EmbeddingCapability>;

const RESOLVED_ENCODERS: readonly ResolvedEncoder[] = [
  {
    providerId: NANOGPT_PROVIDER_ID,
    model: "qwen/qwen3-embedding-8b",
    declared: { ...TEXT_ONLY, dims: 4096, input: ["text"] },
    storedWithWholeFeatures: "6f9c27359796a0f9eb9aa1d468f9c2782cb6001040f9abcd9dbc9e89fea1963d",
    storedByWholeCapability: "7ac25cedad5e51f942cc41168d0cc98961ccf78e24a897fafbdc301e9a570079",
    wholeCapabilityServed: "legacy",
    wholeCapabilityEmbedding: { dims: 4096, mrl: false, maxInputTokens: 32_768, input: ["text"], output: ["vector"], instructionAware: false },
    narrowed: "fb9e6e2586804bd3837ddde455494f4473acca0b3e327aae775f66ce0f33c92f",
  },
  {
    providerId: "google",
    model: "gemini-embedding-001",
    declared: { ...TEXT_ONLY, dims: 3072, input: ["text"] },
    storedWithWholeFeatures: "a39fecce2c7482c94eb26a0a7b04376ef3a9a32fdd754735c10d60b238d5d0a5",
    storedByWholeCapability: "57095f6a5af22116f06c1d1bafb9d03d99a314b8ce05e0c32a9f8eb323050a7c",
    wholeCapabilityServed: "legacy",
    wholeCapabilityEmbedding: {
      dims: 3072,
      mrl: false,
      maxInputTokens: 2048,
      input: ["text"],
      output: ["vector"],
      instructionAware: false,
      retrievalTaskType: true,
    },
    narrowed: "0a09175408019d430a0ed35fdd7069399766353fa36df6b56c033dd37e83ac99",
  },
  {
    providerId: NANOGPT_PROVIDER_ID,
    model: "cohere/embed-5-fast",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "b7ea3a49cfc749288d46157bb8257251d118d5e1170b5aae8c2a204087a686da",
    storedByWholeCapability: "a0be5599790f9f446e5cdad83d6463eebcc3925d0c927a9f7b55d36a7b15adca",
    wholeCapabilityServed: null,
    wholeCapabilityEmbedding: { dims: 2048, mrl: false, maxInputTokens: 512, input: ["text"], output: ["vector"], instructionAware: false },
    narrowed: "6caae1ac2c073ef77e3e833ad0530ee7e309a5d6b27646e2cca5ee6d99a7a3c4",
  },
  {
    providerId: NANOGPT_PROVIDER_ID,
    model: "nvidia/Nemotron-3.5-Embed-1B-BF16",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "edf659542c4233fffc32637e5f61e4ab08c7cbc0cde5ca4d4a703bac117d2c72",
    storedByWholeCapability: "1a0034af06692ab045a27055dae475ace3283ae26d7036344911666d31ae659e",
    wholeCapabilityServed: null,
    wholeCapabilityEmbedding: { dims: 2048, mrl: false, maxInputTokens: 512, input: ["text"], output: ["vector"], instructionAware: false },
    narrowed: "2c89c659017da3aa25930711178d0029f4c084e257db160013b31d27345e6dde",
  },
];

test.each(RESOLVED_ENCODERS)(
  "the built-in $providerId row's $model generation stored before the narrowing is served",
  async ({ providerId, model, declared, storedWithWholeFeatures, storedByWholeCapability, wholeCapabilityServed, wholeCapabilityEmbedding, narrowed }) => {
    const { resolved, space } = await productionGeneration(providerId, model, { embedding: declared });
    expect(vectorSpaceFingerprint(resolved, "embed")).toBe(narrowed);
    const stored = { connectionId: resolved.connectionId, via: "embed", space } as const;
    expect(storedGenerationServes({ ...stored, fingerprint: storedWithWholeFeatures }, { connection: resolved, via: "embed", space })).toBe("legacy");
    // A row that gains a feature later moves neither frozen table, so the library it stored stays served.
    const planted = withPlantedRowFeature(resolved);
    expect(storedGenerationServes({ ...stored, fingerprint: storedWithWholeFeatures }, { connection: planted, via: "embed", space })).toBe("legacy");
    expect(storedGenerationServes({ ...stored, fingerprint: storedByWholeCapability }, { connection: planted, via: "embed", space })).toBe(
      wholeCapabilityServed,
    );
    // A generation another connection row stored is never this one's, whatever its fingerprint.
    expect(storedGenerationServes({ ...stored, connectionId: "conn_other", fingerprint: narrowed }, { connection: resolved, via: "embed", space })).toBeNull();
    // The whole-capability scheme hashed every capability leaf, so its library is served only while the space-defining facts are the ones it held.
    expect(storedGenerationServes({ ...stored, fingerprint: storedByWholeCapability }, { connection: resolved, via: "embed", space })).toBe(
      wholeCapabilityServed,
    );
    // The control: the connection read with the facts that scheme resolved is the library it stored, so a library its
    // facts and today's differ on moved because of them and nothing else.
    const asStored = { ...resolved, capability: { kind: "embedding", embedding: wholeCapabilityEmbedding } } satisfies PinnedConnection;
    expect(storedGenerationServes({ ...stored, fingerprint: storedByWholeCapability }, { connection: asStored, via: "embed", space })).toBe("legacy");
  },
);

// OpenRouter's row states a credit read (`creditsPath` and `creditsReply`) that is no space fact. The narrowing build's
// frozen feature table never held `creditsReply`, so a library that build minted for this row is still its encoder's. The
// fingerprint is the value that build minted for this declaration, stated.
const OPENROUTER_NARROWING_BUILD = "bda553a9c13743252fdbd3e4dc0e604904a1a0516caaf9a26e5568e003a68b29";

test("a library the narrowing build minted for the built-in openrouter row is served", async () => {
  const { resolved, space } = await productionGeneration(OPENROUTER_PROVIDER_ID, "openai/text-embedding-3-small", {
    embedding: { ...TEXT_ONLY, dims: 1536, input: ["text"] },
  });
  const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint: OPENROUTER_NARROWING_BUILD } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("legacy");
});

// A Gemini library whose owner declared the embedder's price under the scheme that hashed every resolved feature. The
// fingerprint is a stated value for this same declaration. The price was the user's own, so the built-in rows' later price
// changes nothing about it.
const DECLARED_GEMINI_PRICE = { inputPerMTok: 0.15, outputPerMTok: 0 };
const GEMINI_STORED_UNDER_DECLARED_PRICE = "d59ae935ff9fd853d4822f3d10551a6e68dda411b037a84997081ee7db7d1536";
const GEMINI_EMBEDDING: Partial<EmbeddingCapability> = { dims: 3072, mrl: false, input: ["text"], output: ["vector"], instructionAware: false };

test("a Gemini library stored before the narrowing under a price the user declared is served, and a different price is another encoder", async () => {
  const { resolved, space } = await productionGeneration("google", "gemini-embedding-001", { embedding: GEMINI_EMBEDDING, price: DECLARED_GEMINI_PRICE });
  const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint: GEMINI_STORED_UNDER_DECLARED_PRICE } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("legacy");
  expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "embed", space })).toBe("legacy");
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
  const itemsImage = ids(itemsRoute, "imageEmbed");
  const vllmImage = ids(vllmRoute, "imageEmbed");
  for (const [position, id] of itemsImage.entries()) {
    expect(id, `identity ${position} must read the route`).not.toBe(vllmImage[position]);
  }
});

type ImageRoute = NonNullable<EndpointFeatures["imageEmbedApi"]>;

function imageLibraryOf(imageItem: EmbeddingImageItem, route?: ImageRoute): typeof CONNECTION & { readonly capability: Capability } {
  const features = route === undefined ? {} : endpointFeaturesSchema.parse({ imageEmbedApi: route });
  return { ...CONNECTION, features, capability: capabilityOf({ input: ["text", "image"], imageItem }) };
}

function identitiesOf(imageItem: EmbeddingImageItem, via: EmbeddingTask, route?: ImageRoute): Record<"connection" | "vectorSpace" | "generation", string> {
  const connection = imageLibraryOf(imageItem, route);
  return {
    connection: connectionFingerprint(connection, via),
    vectorSpace: vectorSpaceFingerprint(connection, via),
    generation: generationIdOf({ ownerId: "owner_fixture", task: via, via, connection, space: CONNECTION.model }),
  };
}

test("the image item form moves an embedding-items image library's identity, and a text library or a vllm-messages one stays put", () => {
  // A text embed never sends an image item, so the form leaves its identity where it was, on either route.
  expect(identitiesOf("part-array", "embed", "embedding-items")).toEqual(identitiesOf("content-object", "embed", "embedding-items"));
  expect(identitiesOf("part-array", "embed", "vllm-messages")).toEqual(identitiesOf("content-object", "embed", "vllm-messages"));
  // vLLM's messages body wraps the image in a chat turn and never carries the form, so changing it re-indexes nothing.
  expect(identitiesOf("part-array", "imageEmbed", "vllm-messages")).toEqual(identitiesOf("content-object", "imageEmbed", "vllm-messages"));
  // The control: the items route sends the form, so each identity the image task holds moves with it.
  const contentObject = identitiesOf("content-object", "imageEmbed", "embedding-items");
  const partArray = identitiesOf("part-array", "imageEmbed", "embedding-items");
  expect(partArray.connection).not.toBe(contentObject.connection);
  expect(partArray.vectorSpace).not.toBe(contentObject.vectorSpace);
  expect(partArray.generation).not.toBe(contentObject.generation);
});

// The vector-space fingerprint of `imageLibraryOf("content-object")`'s image task under an identity that held no image item
// form. The generation it names is stored under it, so the literal is the contract.
const IMAGE_LIBRARY_STORED_BEFORE_FORM = "fe824bb31c53928592a1ab9e2d90fb86a58fa238aa535417b7604fde7742e2ef";

// The fingerprint of `imageLibraryOf("content-object", "vllm-messages")`'s image task under an identity that held the form on
// every route, not only `embedding-items`. A library a vLLM connection adopted under it is stored under the literal.
const VLLM_IMAGE_LIBRARY_STORED_WITH_FORM = "64087659ad8aa7afa13e2f1eb1312d66fb9249083afe044da685572012d6f3ae";

// The vector-space fingerprint of the same encoder as `imageLibraryOf(..., "embedding-items")` with no form stated, which is
// what an identity that hashed no form held for every image library. The capability carries no `imageItem`, so the form leaf
// cannot enter it. An `embedding-items` library stored under it holds the vectors of the form its connection states now, so
// it stays served under either form.
const EMBEDDING_ITEMS_IMAGE_LIBRARY_STORED_BEFORE_FORM = "f5239e00adbbf2dfe7904ab83edcceacc4c87d035b1c85c2511f5606e18bb87f";

test("an embedding-items image library stored under a form-free identity is served under either form", () => {
  const space = CONNECTION.model;
  const stored: StoredGeneration = {
    connectionId: CONNECTION.connectionId,
    via: "imageEmbed",
    space,
    fingerprint: EMBEDDING_ITEMS_IMAGE_LIBRARY_STORED_BEFORE_FORM,
  };
  const served = (generation: StoredGeneration, imageItem: EmbeddingImageItem): ReturnType<typeof storedGenerationServes> =>
    storedGenerationServes(generation, { connection: imageLibraryOf(imageItem, "embedding-items"), via: "imageEmbed", space });
  expect(served(stored, "content-object")).toBe("legacy");
  expect(served(stored, "part-array")).toBe("legacy");
  // The control: an encoder that moved is no such library, so the legacy acceptance is the form-free identity and nothing wider.
  const moved = { ...imageLibraryOf("content-object", "embedding-items"), baseUrl: "http://elsewhere.invalid/v1" };
  expect(storedGenerationServes(stored, { connection: moved, via: "imageEmbed", space })).toBeNull();
});

test("an image library stored under a form-free identity is served under either form until it is adopted, and the form pins it after", () => {
  const space = CONNECTION.model;
  const served = (generation: StoredGeneration, imageItem: EmbeddingImageItem, route?: ImageRoute): ReturnType<typeof storedGenerationServes> =>
    storedGenerationServes(generation, { connection: imageLibraryOf(imageItem, route), via: generation.via, space });
  const stored: StoredGeneration = { connectionId: CONNECTION.connectionId, via: "imageEmbed", space, fingerprint: IMAGE_LIBRARY_STORED_BEFORE_FORM };
  // That connection states no route, so it sends no image and no form is in its identity: either form is the stored library.
  expect(served(stored, "content-object")).toBe("current");
  expect(served(stored, "part-array")).toBe("current");

  // An `embedding-items` library is adopted under the fingerprint of the form it was read under; after that, the other form moves it.
  const adopted = { ...stored, fingerprint: vectorSpaceFingerprint(imageLibraryOf("content-object", "embedding-items"), "imageEmbed") };
  expect(served(adopted, "content-object", "embedding-items")).toBe("current");
  expect(served(adopted, "part-array", "embedding-items")).toBeNull();

  // A vLLM library adopted under the identity that held the form on every route is still its owner's, and the caller narrows it.
  const vllm = { ...stored, fingerprint: VLLM_IMAGE_LIBRARY_STORED_WITH_FORM };
  expect(served(vllm, "content-object", "vllm-messages")).toBe("legacy");
  const narrowed = { ...vllm, fingerprint: vectorSpaceFingerprint(imageLibraryOf("content-object", "vllm-messages"), "imageEmbed") };
  expect(served(narrowed, "content-object", "vllm-messages")).toBe("current");
  expect(served(narrowed, "part-array", "vllm-messages")).toBe("current");

  // A text library holds no form: its stored fingerprint serves under both.
  const text = { ...stored, via: "embed", fingerprint: vectorSpaceFingerprint(imageLibraryOf("content-object", "embedding-items"), "embed") } as const;
  expect(served(text, "content-object", "embedding-items")).toBe("current");
  expect(served(text, "part-array", "embedding-items")).toBe("current");
});

// A NanoGPT text generation stored under the scheme that hashed every resolved feature, for this declaration: the row as it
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
  // A text embed never reads the route, so a route declared after the library was stored moves nothing.
  {
    declared: "no image route, then read under vllm-messages",
    imageEmbedApi: "vllm-messages",
    storedWithWholeFeatures: "6ca3276eba1ff1c776ef70121b06fd367d083a596c740674f035844741ef2ce3",
  },
] as const)("a NanoGPT text generation stored before the narrowing under $declared is served", async ({ imageEmbedApi, storedWithWholeFeatures }) => {
  const { resolved, space } = await productionGeneration(NANOGPT_PROVIDER_ID, "cohere/embed-5-fast", {
    embedding: NANOGPT_TEXT_EMBEDDING,
    ...(imageEmbedApi === undefined ? {} : { imageEmbedApi }),
  });
  const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint: storedWithWholeFeatures } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("legacy");
  expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "embed", space })).toBe("legacy");
});

// A NanoGPT image generation as the all-features scheme stored it: the row as it was, which stated no image route and sent an
// image encoder `embedding-items`, and a user's own route. An image generation holds vectors of the request body it was sent
// with, so the route it is read under must be that one: the row's own `embedding-items` returns the route-less library, and a
// route declared afterwards, another request body and another vector, does not.
const NANOGPT_IMAGE_EMBEDDING: Partial<EmbeddingCapability> = { ...NANOGPT_TEXT_EMBEDDING, input: ["text", "image"] };
const NO_ROUTE_IMAGE_GENERATION = "b7ea3a49cfc749288d46157bb8257251d118d5e1170b5aae8c2a204087a686da";
const ITEMS_IMAGE_GENERATION = "b406b6e185ea46478dc0d7e77549ebd528475d6d1c5c93f396ba9751da1625fa";
const MESSAGES_IMAGE_GENERATION = "0e03bcd0a09aac842fb3042832055819b1fd67ebcaa17bd413a0db93d239a7f9";

test.for([
  { stored: "with no route", fingerprint: NO_ROUTE_IMAGE_GENERATION, readUnder: undefined, served: "legacy" },
  { stored: "with no route", fingerprint: NO_ROUTE_IMAGE_GENERATION, readUnder: "embedding-items", served: "legacy" },
  { stored: "with no route", fingerprint: NO_ROUTE_IMAGE_GENERATION, readUnder: "vllm-messages", served: null },
  { stored: "under embedding-items", fingerprint: ITEMS_IMAGE_GENERATION, readUnder: "embedding-items", served: "legacy" },
  { stored: "under embedding-items", fingerprint: ITEMS_IMAGE_GENERATION, readUnder: "vllm-messages", served: null },
  { stored: "under vllm-messages", fingerprint: MESSAGES_IMAGE_GENERATION, readUnder: "vllm-messages", served: "legacy" },
  { stored: "under vllm-messages", fingerprint: MESSAGES_IMAGE_GENERATION, readUnder: "embedding-items", served: null },
] as const)("a NanoGPT image generation stored $stored is $served when the route is $readUnder", async ({ fingerprint, readUnder, served }) => {
  const { resolved, space } = await productionGeneration(NANOGPT_PROVIDER_ID, "cohere/embed-5-fast", {
    embedding: NANOGPT_IMAGE_EMBEDDING,
    via: "imageEmbed",
    ...(readUnder === undefined ? {} : { imageEmbedApi: readUnder }),
  });
  const stored = { connectionId: resolved.connectionId, via: "imageEmbed", space, fingerprint } as const;
  expect(storedGenerationServes(stored, { connection: resolved, via: "imageEmbed", space })).toBe(served);
  expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "imageEmbed", space })).toBe(served);
});

// What the whole-capability scheme stored for the other embedders the app ships rows for: each provider with no feature of
// its own declared, one embedder declared with every space-defining leaf, and the encoders a user points at. That scheme
// hashed the whole capability and the exact features its row folded to, so these are served only by its own table; the
// control beside each is that a changed endpoint or width moves it.
const WHOLE_CAPABILITY_EMBEDDING: Partial<EmbeddingCapability> = {
  dims: 1024,
  mrl: false,
  maxInputTokens: 8192,
  input: ["text"],
  output: ["vector"],
  instructionAware: false,
};
const ENDPOINT = "http://box.local:8080/v1";

const WHOLE_CAPABILITY_ENCODERS: readonly {
  readonly name: string;
  readonly providerId: string;
  readonly model: string;
  readonly declaration: Declaration;
  readonly stored: string;
}[] = [
  {
    name: "Google",
    providerId: "google",
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING },
    stored: "7ef3a186c6b5da8f077e3df67844b2d45a8870197b2878d8c139f3603c4295d2",
  },
  {
    name: "OpenRouter",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING },
    stored: "a3cfd093643b08765b7bc7ea67aa2495a1e3e2c0abee0a6d6114349ff177441d",
  },
  {
    name: "OpenAI",
    providerId: OPENAI_PROVIDER_ID,
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING },
    stored: "98ae0e2765f6f752b0ad78808bec60d6586c1d8ed9a8ff8f361eb6a65ea1f1c3",
  },
  {
    name: "NanoGPT",
    providerId: NANOGPT_PROVIDER_ID,
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING },
    stored: "8821d2a5483cc28c760c7e39579b1beddde042f65ec864777de4635ffe91a8fe",
  },
  {
    name: "vLLM",
    providerId: VLLM_PROVIDER_ID,
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "e41d2c4be31c3dcb02ac19db3a7f2c370023149563da8880e5fd81e502a4e481",
  },
  {
    name: "LM Studio",
    providerId: "lm-studio",
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "ca54327e2ef921bde25bc4941a520785986c3df009fcd5b9a7a3c54714e31b29",
  },
  {
    name: "Ollama",
    providerId: "ollama",
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "506468b4f7c951c71e20e67b0ca7c6ff96bcaf07ff73facfe68cbb4c900866da",
  },
  {
    name: "llama.cpp",
    providerId: "llama-cpp",
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "b4138e8f65ac601fcc193c0dc34b2b0e54ca4b743f22e9b0aa941c08a66655d3",
  },
  {
    name: "KoboldCpp",
    providerId: "koboldcpp",
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "65cfdb1446bff4c5055ccf8d728a82fd115c0c0d422d92636fbe374e0867b24f",
  },
  {
    name: "a custom OpenAI endpoint",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "probe-embedder",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, baseUrl: ENDPOINT },
    stored: "a4c046820df514397bad1ff833f15cfb20d39c3e959d03bb6e15db81b4657538",
  },
  {
    name: "the device's own encoder",
    providerId: "local-light",
    model: "",
    declaration: { embedding: WHOLE_CAPABILITY_EMBEDDING, seeded: true },
    stored: "a500668d7e98ab45e24f2e40a418922e8730a0981babdb5f7c34a3183ce83136",
  },
  {
    name: "a self-hosted instruction-aware vLLM encoder",
    providerId: VLLM_PROVIDER_ID,
    model: "Qwen/Qwen3-VL-Embedding-2B",
    declaration: {
      baseUrl: "http://127.0.0.1:8704/v1",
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
    },
    stored: "1f00c0fd9fc5707819623450e8c34960bcd524a7642430a07c42699c0412c222",
  },
  {
    name: "a custom endpoint whose window the scheme had to guess",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "cold-embedder",
    declaration: { baseUrl: ENDPOINT, embedding: { dims: 1024, mrl: false, input: ["text"], output: ["vector"], instructionAware: false } },
    stored: "de961494e02c6c2b911c19041e5071edd60aa0d6b587b0f59f2cc36d36d78b51",
  },
];

test.for(WHOLE_CAPABILITY_ENCODERS)(
  "a $name library stored by the whole-capability scheme is served, and the encoder moving is not",
  async ({ providerId, model, declaration, stored: fingerprint }) => {
    const { resolved, space } = await productionGeneration(providerId, model, declaration);
    const stored = { connectionId: resolved.connectionId, via: "embed", space, fingerprint } as const;
    expect(storedGenerationServes(stored, { connection: resolved, via: "embed", space })).toBe("legacy");
    expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "embed", space })).toBe("legacy");

    // The controls: each fact that scheme hashed that defines the vectors, changed, is another encoder and reads as one.
    expect(storedGenerationServes(stored, { connection: { ...resolved, baseUrl: "http://elsewhere.invalid/v1" }, via: "embed", space })).toBeNull();
    expect(storedGenerationServes(stored, { connection: { ...resolved, extras: { changed: true } }, via: "embed", space })).toBeNull();
    const width = resolved.capability.kind === "embedding" ? resolved.capability.embedding.dims : undefined;
    expect(storedGenerationServes(stored, { connection: withEmbedding(resolved, { dims: (width ?? 0) + 1 }), via: "embed", space })).toBeNull();
    const aware = resolved.capability.kind === "embedding" && resolved.capability.embedding.instructionAware;
    expect(storedGenerationServes(stored, { connection: withEmbedding(resolved, { instructionAware: !aware }), via: "embed", space })).toBeNull();
    // The owner's task and the space tag belong to the stored row too, and a provider the table does not hold matches nothing.
    expect(storedGenerationServes({ ...stored, via: "imageEmbed" }, { connection: resolved, via: "embed", space })).toBeNull();
    expect(storedGenerationServes({ ...stored, space: `${space}-other` }, { connection: resolved, via: "embed", space })).toBeNull();
    expect(storedGenerationServes(stored, { connection: { ...resolved, providerId: "another-provider" }, via: "embed", space })).toBeNull();
  },
);

// An image library holds the vectors of the request body it was sent with. The vLLM and custom-endpoint rows state
// `vllm-messages`, which the all-features scheme folded into the fingerprint, and the whole-capability scheme sent that body
// without stating it. Each fingerprint is a stated value, for the row as it stood and for a user who declared the other
// route. The library stays served while today's route is the body it was embedded with, and a route declared afterwards moves it.
const IMAGE_ENDPOINTS = {
  vllm: "http://127.0.0.1:8704/v1",
  [CUSTOM_OPENAI_PROVIDER_ID]: "http://box.local:8080/v1",
} as const;
const IMAGE_EMBEDDING: Partial<EmbeddingCapability> = {
  dims: 1024,
  mrl: false,
  maxInputTokens: 8192,
  input: ["text", "image"],
  output: ["vector"],
  instructionAware: false,
};
const IMAGE_ITEM_EMBEDDING: Partial<EmbeddingCapability> = { ...IMAGE_EMBEDDING, imageItem: "content-object" };

test.for([
  {
    stored: "the row's own route",
    providerId: VLLM_PROVIDER_ID,
    fingerprint: "76622ddbef321bfb60b773a24466ce7a125aae4375fd12b09231134d14bffbe3",
    readUnder: undefined,
    served: "legacy",
  },
  {
    stored: "the row's own route",
    providerId: VLLM_PROVIDER_ID,
    fingerprint: "76622ddbef321bfb60b773a24466ce7a125aae4375fd12b09231134d14bffbe3",
    readUnder: "embedding-items",
    served: null,
  },
  {
    stored: "a declared embedding-items",
    providerId: VLLM_PROVIDER_ID,
    fingerprint: "2bf3455d7338bb2cbdb487d68f20c72e235fe8196d60e6e992f494a8851a0b85",
    readUnder: "embedding-items",
    served: "legacy",
  },
  {
    stored: "a declared embedding-items",
    providerId: VLLM_PROVIDER_ID,
    fingerprint: "2bf3455d7338bb2cbdb487d68f20c72e235fe8196d60e6e992f494a8851a0b85",
    readUnder: undefined,
    served: null,
  },
  // The Custom row no longer states a route. A saved connection is backfilled to declare vllm-messages, so its library is
  // served; a connection that declares none embeds no image, and the library holds a body it cannot send.
  {
    stored: "the row's own route",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "b5ccc5f78b41320fc8899f2825ca5aa4fc3baa7c9ba5c779b78821410211104f",
    readUnder: undefined,
    served: null,
  },
  {
    stored: "the row's own route",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "b5ccc5f78b41320fc8899f2825ca5aa4fc3baa7c9ba5c779b78821410211104f",
    readUnder: "vllm-messages",
    served: "legacy",
  },
  {
    stored: "the row's own route",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "b5ccc5f78b41320fc8899f2825ca5aa4fc3baa7c9ba5c779b78821410211104f",
    readUnder: "embedding-items",
    served: null,
  },
  {
    stored: "a declared embedding-items",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "9bbd61f799344175cdef18881236ff83e09c497f03319d6e19580db3d984ef09",
    readUnder: "embedding-items",
    served: "legacy",
  },
  {
    stored: "a declared embedding-items",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "9bbd61f799344175cdef18881236ff83e09c497f03319d6e19580db3d984ef09",
    readUnder: undefined,
    served: null,
  },
] as const)(
  "a $providerId image generation the build that hashed every feature stored under $stored is $served when the route is $readUnder",
  async ({ providerId, fingerprint, readUnder, served }) => {
    const { resolved, space } = await productionGeneration(providerId, "vl-embedder", {
      baseUrl: IMAGE_ENDPOINTS[providerId],
      embedding: IMAGE_ITEM_EMBEDDING,
      via: "imageEmbed",
      ...(readUnder === undefined ? {} : { imageEmbedApi: readUnder }),
    });
    const stored = { connectionId: resolved.connectionId, via: "imageEmbed", space, fingerprint } as const;
    expect(storedGenerationServes(stored, { connection: resolved, via: "imageEmbed", space })).toBe(served);
    expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "imageEmbed", space })).toBe(served);
  },
);

// The whole-capability scheme sent every openai-compatible image embed as vLLM's messages body and stated no route.
test.for([
  { providerId: VLLM_PROVIDER_ID, fingerprint: "fe89491e4fa77b1443bcc598f494e7add07e6b5b32b2a3512661410d8341785a", readUnder: undefined, served: "legacy" },
  {
    providerId: VLLM_PROVIDER_ID,
    fingerprint: "fe89491e4fa77b1443bcc598f494e7add07e6b5b32b2a3512661410d8341785a",
    readUnder: "vllm-messages",
    served: "legacy",
  },
  { providerId: VLLM_PROVIDER_ID, fingerprint: "fe89491e4fa77b1443bcc598f494e7add07e6b5b32b2a3512661410d8341785a", readUnder: "embedding-items", served: null },
  {
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "0ea2e8353fca931a0cf02195616725da463c7e14d9665151695e1777f94d9db9",
    readUnder: undefined,
    served: "legacy",
  },
  {
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "0ea2e8353fca931a0cf02195616725da463c7e14d9665151695e1777f94d9db9",
    readUnder: "vllm-messages",
    served: "legacy",
  },
  {
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    fingerprint: "0ea2e8353fca931a0cf02195616725da463c7e14d9665151695e1777f94d9db9",
    readUnder: "embedding-items",
    served: null,
  },
] as const)(
  "a $providerId image generation the whole-capability scheme stored is $served when the route is $readUnder",
  async ({ providerId, fingerprint, readUnder, served }) => {
    const { resolved, space } = await productionGeneration(providerId, "vl-embedder", {
      baseUrl: IMAGE_ENDPOINTS[providerId],
      embedding: IMAGE_EMBEDDING,
      via: "imageEmbed",
      ...(readUnder === undefined ? {} : { imageEmbedApi: readUnder }),
    });
    const stored = { connectionId: resolved.connectionId, via: "imageEmbed", space, fingerprint } as const;
    expect(storedGenerationServes(stored, { connection: resolved, via: "imageEmbed", space })).toBe(served);
    expect(storedGenerationServes(stored, { connection: withPlantedRowFeature(resolved), via: "imageEmbed", space })).toBe(served);
  },
);

test.each(STORED_ENCODERS)("the identity of $name is the one already stored", ({ connection, embedding, space, fingerprint, vectorSpace, generation }) => {
  const identity = { ...CONNECTION, ...connection, capability: { kind: "embedding", embedding } satisfies Capability };
  expect({
    fingerprint: connectionFingerprint(identity, "embed"),
    vectorSpace: vectorSpaceFingerprint(identity, "embed"),
    generation: generationIdOf({ ownerId: "owner_fixture", task: "embed", via: "embed", connection: identity, space }),
  }).toStrictEqual({ fingerprint, vectorSpace, generation });
});
