// @subject packages/server/src/primitives/embedding-generation/index.ts
// The generation id names the CONCRETE ENCODER that produced a vector, so it hashes exactly the facts that define
// the vector space. Whether a leaf is a guess, and the input/batch limits, say how much text a request may carry and
// how sure the read is, not what geometry the reply lands in: reading the same OpenRouter embedder with a warm
// catalogue and again after a failed refresh must mint the SAME id, or every cold read queues a reindex of a library
// nothing moved. A real space change still mints a new id.

import type { Principal } from "@orb/contracts/identity";
import type { Capability } from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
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

// Built-in rows resolved through the product, every space-defining leaf declared so no catalog read can move one.
// `storedWithWholeFeatures` is the fingerprint each generation was stored with before the identity narrowed to the
// space-defining features, read off the code that minted it; `narrowed` is the one it mints now. The NanoGPT text
// embedder and the Google embedder keep their stored generations; NanoGPT's Cohere Embed 5 and Nemotron 3.5 Embed gained
// image input and their input-type words, so theirs moved.
interface ResolvedEncoder {
  readonly providerId: string;
  readonly model: string;
  readonly declared: Partial<EmbeddingCapability>;
  readonly storedWithWholeFeatures: string;
  readonly narrowed: string;
  readonly served: ReturnType<typeof storedGenerationServes>;
}

const TEXT_ONLY = { mrl: false, output: ["vector"], instructionAware: false } as const satisfies Partial<EmbeddingCapability>;

const RESOLVED_ENCODERS: readonly ResolvedEncoder[] = [
  {
    providerId: "nanogpt",
    model: "qwen/qwen3-embedding-8b",
    declared: { ...TEXT_ONLY, dims: 4096, input: ["text"] },
    storedWithWholeFeatures: "3eb723c01722cbcf902dd400fabec11f010b6bb836c588b26cad3bd8a3e14249",
    narrowed: "d95ed0ff688ad5ab091888b2848643c406aa386a6007178a8cff4b21fb4c58ae",
    served: "whole-features",
  },
  {
    providerId: "google",
    model: "gemini-embedding-001",
    declared: { ...TEXT_ONLY, dims: 3072, input: ["text"] },
    storedWithWholeFeatures: "712485374b1c02f183a56144b5c28e0323ec52f086d5123f9f9649c419406fbe",
    narrowed: "848d3e9275f6f1ea129accd04a3eb025281176d044316f166e0eb90ae0eb4b57",
    served: "whole-features",
  },
  {
    providerId: "nanogpt",
    model: "cohere/embed-5-fast",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "b7330cecd3fabcacf5648ff525920244c8fc08eec916de9ce6025dd8caf604d9",
    narrowed: "27f43226cc17031478ced279ef425a16491649555c5668e3a272bf628f190880",
    served: null,
  },
  {
    providerId: "nanogpt",
    model: "nvidia/Nemotron-3.5-Embed-1B-BF16",
    declared: { ...TEXT_ONLY, dims: 2048 },
    storedWithWholeFeatures: "60af0188d636cb7d795b1fcc025ddcc4022a2eeaa2635e87746d952928678df8",
    narrowed: "508bc4c5a668a2cad75dbde78cca2e843c11bb47736e8e258b33416a0ee1707c",
    served: null,
  },
];

test.each(RESOLVED_ENCODERS)(
  "the built-in $providerId row's $model generation stored before the narrowing is served: $served",
  async ({ providerId, model, declared, storedWithWholeFeatures, narrowed, served }) => {
    const refused: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
    await using root = await createServerHarness({
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      providerFetch: refused,
      networkExecution: { fetch: refused, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    });
    const principal = await root.principalFor(root.ownerId);
    const credential = await root.services.credentials.add({ principal, provider: providerId, key: KEY });
    const row = await root.services.connection.create({
      principal,
      providerId,
      credentialId: credential.id,
      baseUrl: null,
      model,
      declared: { kind: "embedding", embedding: declared },
      allowBackground: true,
    });
    const resolved = await resolveEmbed(root, principal, row.id);
    const space = embedSpaceOf(resolved.model, embedDtypeOf(resolved.capability));
    expect(vectorSpaceFingerprint(resolved)).toBe(narrowed);
    const stored = { connectionId: resolved.connectionId, via: "embed", space } as const;
    expect(storedGenerationServes({ ...stored, fingerprint: storedWithWholeFeatures }, { connection: resolved, via: "embed", space })).toBe(served);
    // A generation another connection row stored is never this one's, whatever its fingerprint.
    expect(storedGenerationServes({ ...stored, connectionId: "conn_other", fingerprint: narrowed }, { connection: resolved, via: "embed", space })).toBeNull();
  },
);

const SAMPLE_PRICE = { inputPerMTok: 0.02, outputPerMTok: 0 };

test("a feature that defines no vector space, or a price, leaves the identity where it was, and the image route moves it", () => {
  const capability = capabilityOf();
  const base = { ...CONNECTION, capability };
  const ids = (features: Readonly<Record<string, unknown>>): readonly string[] => {
    const connection = { ...base, features };
    return [
      connectionFingerprint(connection),
      vectorSpaceFingerprint(connection),
      generationIdOf({ ownerId: "owner_fixture", task: "embed", via: "embed", connection, space: CONNECTION.model }),
    ];
  };
  const stated = ids({});
  expect(ids(endpointFeaturesSchema.parse({ forbiddenIsNotCredentialVerdict: true, keyCheckPath: "/models" }))).toEqual(stated);
  expect(ids(endpointFeaturesSchema.parse({ pricing: SAMPLE_PRICE }))).toEqual(stated);
  // The control: the hash still reads the features, so the image request body names another space.
  expect(ids(endpointFeaturesSchema.parse({ imageEmbedApi: "embedding-items" }))).not.toContain(stated[0]);
});

test.each(STORED_ENCODERS)("the identity of $name is the one already stored", ({ connection, embedding, space, fingerprint, vectorSpace, generation }) => {
  const identity = { ...CONNECTION, ...connection, capability: { kind: "embedding", embedding } satisfies Capability };
  expect({
    fingerprint: connectionFingerprint(identity),
    vectorSpace: vectorSpaceFingerprint(identity),
    generation: generationIdOf({ ownerId: "owner_fixture", task: "embed", via: "embed", connection: identity, space }),
  }).toStrictEqual({ fingerprint, vectorSpace, generation });
});
