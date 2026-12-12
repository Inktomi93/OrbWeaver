// What each chat route's converter does with each attachment type, stated per route.
// `tests/inference/backends/wire/chat-request-witness.int.test.ts` proves a route's wire body matches `attachmentVerdictOf`;
// this one pins the verdicts themselves, including the two converters whose turns the witness cannot drive (Ollama's native
// chat and the agent runtime), a model that states no file input, and the attachment types a composer offers.
// @subject packages/inference/src/roles/attachment-fit.ts

import { PDF_MIME, PLAIN_TEXT_MIME, WAV_MIME } from "@orb/contracts/assets";
import type { GenerationCapability } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { attachableTypesOf, attachmentVerdictOf } from "#inference/roles/attachment-fit.ts";
import { planRoute } from "../plan/plan.fixtures.ts";
import { createRuntimeRoot } from "./runtime.fixtures.ts";

type Provider = Parameters<typeof planRoute>[1]["providerId"];

const SEES_EVERYTHING: Pick<GenerationCapability, "input"> = { input: ["text", "image", "audio", "video", "file"] };
const SEES_PICTURES: Pick<GenerationCapability, "input"> = { input: ["text", "image"] };
const TYPES = [WAV_MIME, PDF_MIME, PLAIN_TEXT_MIME, "image/png", "video/mp4", "audio/ogg", "text/markdown"] as const;

const VERDICTS: readonly (readonly [Provider, readonly string[]])[] = [
  // The compatible converter: everything but a recording that is not WAV or MP3.
  [VLLM_PROVIDER_ID, ["carried", "carried", "carried", "carried", "carried", "withheld", "carried"]],
  // OpenAI's own chat converter: pictures, WAV and PDF ride; a text file rides as the turn's text; a video does not.
  [OPENAI_PROVIDER_ID, ["carried", "carried", "as-text", "carried", "withheld", "withheld", "as-text"]],
  // Ollama's native chat keeps pictures and text, and loses a PDF, a recording and a video.
  ["ollama", ["withheld", "withheld", "carried", "carried", "withheld", "withheld", "carried"]],
  ["anthropic", ["withheld", "carried", "carried", "carried", "withheld", "withheld", "as-text"]],
  ["google", ["carried", "carried", "carried", "carried", "carried", "carried", "carried"]],
  // The agent runtime's prompt carries only the turn's pictures.
  ["claude-sub", ["withheld", "withheld", "withheld", "carried", "withheld", "withheld", "withheld"]],
];

test.for(VERDICTS)("%s: each attachment type gets its stated verdict from a model that states every input", async ([providerId, expected]) => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId, capability: SEES_EVERYTHING });
  expect(TYPES.map((type) => attachmentVerdictOf(route.connection, type))).toEqual(expected);
});

test("a model that states no file input still reads a text file as the turn's text, wherever the converter has an arm for it, and nothing else", async () => {
  await using root = await createRuntimeRoot();
  const verdicts = async (providerId: Provider): Promise<readonly string[]> => {
    const route = await planRoute(root, { providerId, capability: SEES_PICTURES });
    return [PLAIN_TEXT_MIME, PDF_MIME, "image/png"].map((type) => attachmentVerdictOf(route.connection, type));
  };
  expect(await verdicts("anthropic")).toEqual(["as-text", "withheld", "carried"]);
  expect(await verdicts("ollama")).toEqual(["as-text", "withheld", "carried"]);
  expect(await verdicts(VLLM_PROVIDER_ID)).toEqual(["as-text", "withheld", "carried"]);
  // The agent runtime has no text arm, so the text file leaves with the rest.
  expect(await verdicts("claude-sub")).toEqual(["withheld", "withheld", "carried"]);
});

test("a composer offers a type beside pictures and video only where the route sends it", async () => {
  await using root = await createRuntimeRoot();
  const offered = async (providerId: Provider, capability: Pick<GenerationCapability, "input">): Promise<readonly string[]> =>
    attachableTypesOf((await planRoute(root, { providerId, capability })).connection);
  expect(await offered("anthropic", SEES_EVERYTHING)).toEqual([PDF_MIME, PLAIN_TEXT_MIME]);
  expect(await offered("ollama", SEES_EVERYTHING)).toEqual([PLAIN_TEXT_MIME]);
  expect(await offered("claude-sub", SEES_EVERYTHING)).toEqual([]);
  expect(await offered("google", SEES_EVERYTHING)).toEqual([WAV_MIME, "audio/mpeg", PDF_MIME, PLAIN_TEXT_MIME]);
  // A model that sees no file still gets its text files read, and no more.
  expect(await offered("anthropic", SEES_PICTURES)).toEqual([PLAIN_TEXT_MIME]);
});

// The Messages API takes four picture types and answers 400 to any other, while the SDK converter passes every `image/*`
// part through; a type outside the four is withheld before the converter sees it.
test("a picture type the Messages API refuses is withheld on its wire and carried where the converter takes any image", async () => {
  await using root = await createRuntimeRoot();
  const verdictsOn = async (providerId: Provider): Promise<readonly string[]> => {
    const route = await planRoute(root, { providerId, capability: SEES_PICTURES });
    return ["image/webp", "image/avif", "image/apng"].map((type) => attachmentVerdictOf(route.connection, type));
  };
  expect(await verdictsOn("anthropic")).toEqual(["carried", "withheld", "withheld"]);
  expect(await verdictsOn("google")).toEqual(["carried", "carried", "carried"]);
});
