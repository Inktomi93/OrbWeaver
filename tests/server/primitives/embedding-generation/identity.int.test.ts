// @subject packages/server/src/primitives/embedding-generation/index.ts
// The generation id names the CONCRETE ENCODER that produced a vector, so it hashes exactly the facts that define
// the vector space. An estimation mark (`windowEstimated`, `dimsEstimated`) and the input/batch limits say how
// much text a request may carry, not what geometry the reply lands in: reading the same OpenRouter embedder with a
// warm catalogue and again after a failed refresh must mint the SAME id, or every cold read queues a reindex of a
// library nothing moved. A real space change still mints a new id.

import type { Principal } from "@orb/contracts/identity";
import type { Capability } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, EMBEDDING_FLOOR, embedDtypeOf, embedSpaceOf, providerDialect } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { connectionFingerprint, generationIdOf, vectorSpaceFingerprint } from "#server/primitives/embedding-generation/index.ts";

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

test("the estimation marks and request limits a cold catalogue adds do not move the generation id", () => {
  const stated = idOfCapability(capabilityOf());
  // The pair a warm → cold catalogue read produces: the window falls to the floor and marks itself guessed, the width
  // mark appears, and a batch bound disappears. None of it changes a vector.
  const estimated = idOfCapability(
    capabilityOf({ ...EMBEDDING_FLOOR, dims: STATED.dims, dimsEstimated: true, maxBatchInputs: 64, input: ["text"], output: ["vector"] }),
  );
  expect(estimated).toBe(stated);
  // A mark clearing alone (a catalogue that starts stating what it used to guess) also keeps the id.
  expect(idOfCapability(capabilityOf({ dimsEstimated: true, windowEstimated: true }))).toBe(stated);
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
  const { resolved } = await root.app.runtime.resolve({ principal, task: "embed", connectionId, signal: new AbortController().signal });
  return resolved;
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
  // Positive control: the cold read fell back to the floor and marked it guessed, so the pair is not trivially equal.
  expect(coldCapability).toMatchObject({ maxInputTokens: EMBEDDING_FLOOR.maxInputTokens, windowEstimated: true });

  up = true;
  await root.services.connection.refreshCatalog({ providerId: provider.id });
  const warm = await resolveEmbed(root, principal, row.id);
  const warmCapability = warm.capability.kind === "embedding" ? warm.capability.embedding : null;
  // Positive control: the catalogue's window won the fold, so this arm really read the warm mirror.
  expect(warmCapability).toMatchObject({ maxInputTokens: CONTEXT_LENGTH });
  expect(warmCapability?.windowEstimated).toBeUndefined();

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
    name: "the same encoder read cold, with its estimation marks set",
    connection: { providerId: "vllm", model: "Qwen/Qwen3-VL-Embedding-2B", baseUrl: "http://127.0.0.1:8704/v1" },
    embedding: {
      dims: 2048,
      mrl: true,
      maxInputTokens: 512,
      windowEstimated: true,
      dimsEstimated: true,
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

test.each(STORED_ENCODERS)("the identity of $name is the one already stored", ({ connection, embedding, space, fingerprint, vectorSpace, generation }) => {
  const identity = { ...CONNECTION, ...connection, capability: { kind: "embedding", embedding } satisfies Capability };
  expect({
    fingerprint: connectionFingerprint(identity),
    vectorSpace: vectorSpaceFingerprint(identity),
    generation: generationIdOf({ ownerId: "owner_fixture", task: "embed", via: "embed", connection: identity, space }),
  }).toStrictEqual({ fingerprint, vectorSpace, generation });
});
