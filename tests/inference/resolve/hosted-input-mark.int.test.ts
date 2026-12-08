// @subject packages/inference/src/capability/floor.ts
// A hosted route keeps the fail-closed text-only input for a model nothing describes, and that member's fact is a guess,
// so the editor and the add step can tell it from a model whose list or row states text only. An endpoint row's own
// server posture is unchanged: an undescribed model there opens to image and video, and those two members' facts are
// the guesses. A hosted list's audio and file members reach the capability as stated facts; the floor never guesses them.
import type { GenerationCapability } from "@orb/contracts/inference";
import {
  isGuessed,
  leafAt,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  requireGenerationRead,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const PLAIN_MODEL = "vendor/plain-model";

/** The provider's model list answers `rows` on its chat list and nothing on any side list. */
function listing(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

interface InputFacts {
  readonly input: GenerationCapability["input"];
  /** The members the connection takes whose fact stands on a guess. */
  readonly guessed: GenerationCapability["input"];
}

async function inputOf(providerId: string, model: string, rows: readonly Record<string, unknown>[] = []): Promise<InputFacts> {
  await using root = await createRuntimeRoot({ providerFetch: listing(rows) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const baseUrl = providerId === VLLM_PROVIDER_ID ? RUNTIME_ENDPOINT : null;
  const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl, model });
  const { generation, leaves } = requireGenerationRead(
    capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal })),
  );
  return { input: generation.input, guessed: generation.input.filter((member) => isGuessed(leafAt(leaves, ["input"], member))) };
}

test("a hosted model nothing describes reads as text only, a guess", async () => {
  expect(await inputOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL)).toEqual({ input: ["text"], guessed: ["text"] });
});

test("a hosted model whose list states text only guesses nothing", async () => {
  const stated = { id: PLAIN_MODEL, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] } };
  expect(await inputOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL, [stated])).toEqual({ input: ["text"], guessed: [] });
});

test("a model a hosted catalog states as text only guesses nothing", async () => {
  const stated = { id: PLAIN_MODEL, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] }, ["supported_parameters"]: [] };
  expect(await inputOf(OPENROUTER_PROVIDER_ID, PLAIN_MODEL, [stated])).toEqual({ input: ["text"], guessed: [] });
});

test("a hosted row that names audio and file keeps both, and guesses neither", async () => {
  const stated = { id: PLAIN_MODEL, architecture: { ["input_modalities"]: ["text", "image", "audio", "file"], ["output_modalities"]: ["text"] } };
  expect(await inputOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL, [stated])).toEqual({ input: ["text", "image", "audio", "file"], guessed: [] });
});

test("a hosted model a curated row describes guesses nothing", async () => {
  expect(await inputOf("google", "gemini-3.5-flash-lite")).toEqual({ input: ["text", "image", "video", "audio", "file"], guessed: [] });
});

test("a direct OpenAI chat model takes the images and PDFs its docs state, and o3-mini states text only", async () => {
  expect(await inputOf(OPENAI_PROVIDER_ID, "gpt-6-luna")).toEqual({ input: ["text", "image", "file"], guessed: [] });
  expect(await inputOf(OPENAI_PROVIDER_ID, "o3-mini")).toEqual({ input: ["text"], guessed: [] });
});

test("an undescribed model on the user's own server opens to image and video, every member a guess", async () => {
  // Nothing states the text member either: it stands on the kind floor, a guess on a hosted route and here alike.
  expect(await inputOf(VLLM_PROVIDER_ID, PLAIN_MODEL)).toEqual({ input: ["text", "image", "video"], guessed: ["text", "image", "video"] });
});
