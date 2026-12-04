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
import { PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { generationIdOf } from "#server/primitives/embedding-generation/index.ts";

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

test("the same OpenRouter embedder mints one generation id warm and cold", async () => {
  let up = true;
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
    // The width is the deployment's statement; the window is left to the catalogue so the warm/cold pair can differ.
    declared: { kind: "embedding", embedding: { dims: EMBEDDING_ID } },
    allowBackground: true,
  });

  const warm = await resolveEmbed(root, principal, row.id);
  const warmCapability = warm.capability.kind === "embedding" ? warm.capability.embedding : null;
  // Positive control: the catalogue's window won the fold, so this arm really read the warm mirror.
  expect(warmCapability).toMatchObject({ maxInputTokens: CONTEXT_LENGTH });
  expect(warmCapability?.windowEstimated).toBeUndefined();

  up = false;
  await root.services.connection.refreshCatalog({ providerId: provider.id });
  const cold = await resolveEmbed(root, principal, row.id);
  const coldCapability = cold.capability.kind === "embedding" ? cold.capability.embedding : null;
  // Positive control: the cold read fell back to the floor and marked it guessed, so the pair is not trivially equal.
  expect(coldCapability).toMatchObject({ maxInputTokens: EMBEDDING_FLOOR.maxInputTokens, windowEstimated: true });
  expect(present(coldCapability).maxInputTokens).not.toBe(CONTEXT_LENGTH);

  expect(generationOfSnapshot(root, cold)).toBe(generationOfSnapshot(root, warm));
});
