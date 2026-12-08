// @subject packages/inference/src/backends/google/options.ts
// What a Gemini chat turn spells in its `generationConfig` beyond the samplers. The attachment detail rides as
// `mediaResolution` only on a turn that carries an image, and a row's own `mediaResolution` extra outranks it. An
// image-capable model is told its reply modalities, text and image only when the reply media asks for both. A verbosity
// the row states is dropped with a warning, because Gemini has no such field. Entry: the executor's chat turn, Google's
// host scripted.
import type { ImageDetail, WarningCode } from "@orb/contracts/inference";
import { GENERATION_FLOOR, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { mediaPart, textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import type { WireConnectionInput } from "../../roles/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "gemini-3.8-flash";
const PICTURE = "data:image/png;base64,aGk=";
const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] }, finishReason: "STOP" }] };

const configSchema = z.object({ generationConfig: z.record(z.string(), z.unknown()) });

const TEXT_ROW: readonly ChatHistoryMessage[] = [{ role: "user", content: [textPart("Describe the orb.")] }];
const IMAGE_ROW: readonly ChatHistoryMessage[] = [{ role: "user", content: [textPart("Describe the orb."), mediaPart({ kind: "image", url: PICTURE })] }];

/** Google's chat host: one streamed text frame, each request's generation config recorded. */
function chatHost(configs: Record<string, unknown>[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    configs.push(configSchema.parse(await request.json()).generationConfig);
    return new Response(`data: ${JSON.stringify(TEXT_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
}

interface Turn {
  readonly history: readonly ChatHistoryMessage[];
  readonly imageDetail?: ImageDetail;
  readonly replyMedia?: "text" | "text+image";
}

async function turnOn(
  root: ServerTestHarness,
  fields: Partial<WireConnectionInput<"chat">>,
  turn: Turn,
): Promise<readonly { readonly code: WarningCode; readonly message: string }[]> {
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: MODEL, ...fields });
  const result = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: turn.replyMedia === undefined ? {} : { replyMedia: turn.replyMedia },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: turn.history,
    ...(turn.imageDetail === undefined ? {} : { attachmentQuality: { imageDetail: turn.imageDetail, videoMaxResolution: "720" } }),
  });
  return result.events.flatMap((event) => (event.kind === "warning" ? [{ code: event.code, message: event.message }] : []));
}

test("the attachment detail rides as the media resolution only beside an image, and the row's own extra outranks it", async () => {
  const configs: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: chatHost(configs) });
  const seesImages = { capability: generationCapability({ input: ["text", "image"] }) };
  await turnOn(root, seesImages, { history: IMAGE_ROW, imageDetail: "high" });
  await turnOn(root, seesImages, { history: IMAGE_ROW, imageDetail: "auto" });
  await turnOn(root, seesImages, { history: TEXT_ROW, imageDetail: "high" });
  await turnOn(root, { ...seesImages, extras: { mediaResolution: "MEDIA_RESOLUTION_MEDIUM" } }, { history: IMAGE_ROW, imageDetail: "low" });
  expect(configs.map((config) => config["mediaResolution"])).toEqual(["MEDIA_RESOLUTION_HIGH", undefined, undefined, "MEDIA_RESOLUTION_MEDIUM"]);
});

test("an image-capable model is told text and image only when the reply media asks for both, and a text model is told nothing", async () => {
  const configs: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: chatHost(configs) });
  const drawsImages = { capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["text", "image"] } }) };
  await turnOn(root, drawsImages, { history: TEXT_ROW, replyMedia: "text+image" });
  await turnOn(root, drawsImages, { history: TEXT_ROW, replyMedia: "text" });
  await turnOn(root, { capability: generationCapability() }, { history: TEXT_ROW });
  expect(configs.map((config) => config["responseModalities"])).toEqual([["TEXT", "IMAGE"], ["TEXT"], undefined]);
});

test("a verbosity the row states is dropped with a warning naming Gemini, and a row stating none raises no warning", async () => {
  const configs: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: chatHost(configs) });
  const stated = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: MODEL,
    capability: generationCapability({ verbosity: ["low", "high"] }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(stated),
    params: { verbosity: "low" },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: TEXT_ROW,
  });
  const dropped = turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.verbosityDropped ? [event.message] : []));
  expect(dropped).toEqual(["Google has no verbosity option"]);
  expect(JSON.stringify(configs[0])).not.toContain("low");
  const control = await turnOn(root, { capability: generationCapability() }, { history: TEXT_ROW });
  expect(control.filter((warning) => warning.code === WARNING_CODE.verbosityDropped)).toEqual([]);
});
