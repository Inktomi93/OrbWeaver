// @subject packages/server/src/domain/imagery/verbs/generate-picture.ts
// @subject packages/server/src/domain/imagery/verbs/image-provider-ops.ts
// A picture asked for at a ratio and a seed through the imagery door: a wire with a channel for each sends both in its
// body with the values the caller stated, and a wire with none sends neither and names each dropped field and its value.
// Each case runs `imagery.generatePicture` on the composed root and captures what the provider received.

import type { ChatBusEvent } from "@orb/contracts/chat";
import type { Principal, RequestPrincipal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import type { ImageAspectRatio } from "@orb/contracts/imagery";
import { OPENROUTER_PROVIDER_ID, providerDefSchema, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes, seedAdminProvider } from "@orb/testkit/node/composed";
import { z } from "zod";
import { CAPTION, CAPTION_MODE, HOST_KEY, IMAGE_MODEL, physicalExecution, policyRoom } from "./imagery-policy-room.fixtures.ts";

const RATIO: ImageAspectRatio = "21:9";
const SEED = 7;
const NATIVE_ENDPOINT = "https://ratio-seed-native.test/v1beta";
const NATIVE_MODEL = "ratio-seed-native";
const NO_CHANNEL_KEYS = ["aspect_ratio", "aspectRatio", "seed"] as const;

const nativeBodySchema = z.looseObject({
  generationConfig: z.looseObject({
    seed: z.number().optional(),
    imageConfig: z.looseObject({ aspectRatio: z.string().optional() }).optional(),
  }),
});
const imagesBodySchema = z.looseObject({ prompt: z.string() });

function pictureRequest(caller: RequestPrincipal): {
  readonly automationDepth: 0;
  readonly signal: AbortSignal;
  readonly caller: Principal;
  readonly mode: "free";
  readonly prompt: string;
  readonly funder: AdmittedFunder;
} {
  return { automationDepth: 0, signal: new AbortController().signal, caller, mode: "free", prompt: "The orbital loom.", funder: ownFunderOf(caller) };
}

/** A native Google image endpoint that answers `scripted` generateContent calls with `pixels`; every request it receives
 *  lands in `requests`. */
function nativeGoogleFetch(args: { readonly requests: Request[]; readonly pixels: { bytes: Uint8Array }; readonly scripted: number }): typeof fetch {
  let remaining = args.scripted;
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET" && request.url.startsWith(`${NATIVE_ENDPOINT}/models`)) {
      return Promise.resolve(Response.json({ models: [{ name: `models/${NATIVE_MODEL}`, supportedGenerationMethods: ["generateContent"] }] }));
    }
    if (request.method !== "POST" || request.url !== `${NATIVE_ENDPOINT}/models/${NATIVE_MODEL}:generateContent` || remaining === 0) {
      return Promise.reject(new Error("the finite native image script rejected an unscripted request"));
    }
    remaining -= 1;
    args.requests.push(request.clone());
    return Promise.resolve(
      Response.json({
        candidates: [
          {
            content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from(args.pixels.bytes).toString("base64") } }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
      }),
    );
  };
}

/** The native Google image model, bound as the owner's generateImage role. `edit` states the model takes an image to edit. */
async function bindNativeGoogleImage(root: ServerTestHarness, principal: Principal, edit: boolean): Promise<void> {
  const provider = providerDefSchema.parse({
    id: "ratio-seed-native",
    label: "Ratio and seed native image",
    wire: "google-generative-ai",
    auth: "endpoint",
    apis: ["google-generative-ai"],
    catalog: "url",
    metered: true,
  });
  await seedAdminProvider(root, provider, principal.userId);
  const credential = await root.services.credentials.add({ principal, provider: provider.id, key: HOST_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: provider.id,
    credentialId: credential.id,
    baseUrl: NATIVE_ENDPOINT,
    model: NATIVE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["image"] }, ...(edit ? { image: { edit: true } } : {}) },
    },
  });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: connection.id });
}

function nativeGoogleHarness(args: {
  readonly requests: Request[];
  readonly pixels: { bytes: Uint8Array };
  readonly scripted: number;
}): ReturnType<typeof createServerHarness> {
  return createServerHarness({
    startJobs: false,
    secretBoxKey: Buffer.alloc(32, 3),
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: nativeGoogleFetch(args),
  });
}

test("a Google picture carries the stated ratio and seed in its generation config, and states neither when the caller did not", async () => {
  const requests: Request[] = [];
  const pixels: { bytes: Uint8Array } = { bytes: new Uint8Array() };
  await using root = await nativeGoogleHarness({ requests, pixels, scripted: 2 });
  pixels.bytes = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const principal = await root.requestPrincipalFor(root.ownerId);
  await bindNativeGoogleImage(root, principal, false);

  const stated = await root.services.imagery.generatePicture({ ...pictureRequest(principal), aspectRatio: RATIO, seed: SEED });
  expect(stated.warnings).toEqual([]);
  const withStated = nativeBodySchema.parse(await requests[0]?.json());
  expect(withStated.generationConfig.imageConfig?.aspectRatio).toBe(RATIO);
  expect(withStated.generationConfig.seed).toBe(SEED);

  // The control: the same wire, asked for neither, states the free mode's own square and no seed, so the two values above
  // came from the caller and not from a default.
  await root.services.imagery.generatePicture(pictureRequest(principal));
  const unstated = nativeBodySchema.parse(await requests[1]?.json());
  expect(unstated.generationConfig.imageConfig?.aspectRatio).toBe("1:1");
  expect(unstated.generationConfig).not.toHaveProperty("seed");
});

test("an images API with no ratio or seed channel sends neither, and names each field and the value it was asked for", async () => {
  using wire = physicalExecution([]);
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 3), providerFetch: wire.execute });
  const room = await policyRoom(root);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const picture = await root.services.imagery.generatePicture({ ...pictureRequest(room.host), aspectRatio: RATIO, seed: SEED });

  expect(picture.images).toHaveLength(1);
  expect(picture.warnings).toEqual([
    { code: WARNING_CODE.imageFeatureDropped, detail: expect.stringContaining(IMAGE_MODEL), field: "aspectRatio", value: RATIO },
    { code: WARNING_CODE.imageFeatureDropped, detail: expect.stringContaining(IMAGE_MODEL), field: "seed", value: SEED },
  ]);
  const posted = wire.requests.filter((request) => new URL(request.url).pathname.endsWith("/images/generations"));
  expect(posted).toHaveLength(1);
  const body = imagesBodySchema.parse(await posted[0]?.json());
  expect(body.prompt).toContain("The orbital loom.");
  for (const key of NO_CHANNEL_KEYS) {
    expect(body, `the body carries no ${key}`).not.toHaveProperty(key);
  }
});

test("OpenRouter carries the ratio and seed on both image routes: its images fields, and its chat completion's image_config and seed", async () => {
  const bodies: unknown[] = [];
  let pixels: Uint8Array = new Uint8Array();
  const chatReply = (): Response =>
    Response.json({
      id: "image-reply",
      object: "chat.completion",
      created: 0,
      model: IMAGE_MODEL,
      choices: [
        {
          index: 0,
          ["finish_reason"]: "stop",
          message: {
            role: "assistant",
            content: "",
            images: [{ type: "image_url", ["image_url"]: { url: `data:image/png;base64,${Buffer.from(pixels).toString("base64")}` } }],
          },
        },
      ],
    });
  await using root = await createServerHarness({
    startJobs: false,
    secretBoxKey: Buffer.alloc(32, 3),
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST") {
        return Response.json({ object: "list", data: [] });
      }
      bodies.push(await request.clone().json());
      return new URL(request.url).pathname.endsWith("/images")
        ? Response.json({ data: [{ ["b64_json"]: Buffer.from(pixels).toString("base64") }] })
        : chatReply();
    },
  });
  pixels = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const principal = await root.requestPrincipalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: HOST_KEY });
  const connect = async (images: "images-api" | "chat-modalities"): Promise<void> => {
    const connection = await root.services.connection.create({
      principal,
      providerId: OPENROUTER_PROVIDER_ID,
      credentialId: credential.id,
      baseUrl: null,
      model: IMAGE_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { context: { window: 32_000 }, output: { modalities: ["text", "image"] } },
        server: { detectServer: false },
        routes: [
          { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images } },
          { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images } },
        ],
      },
    });
    await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: connection.id });
  };
  const ask = { ...pictureRequest(principal), aspectRatio: RATIO, seed: SEED } as const;

  await connect("images-api");
  const carried = await root.services.imagery.generatePicture(ask);
  expect(carried.warnings).toEqual([]);
  expect(bodies).toEqual([expect.objectContaining({ ["aspect_ratio"]: RATIO, seed: SEED })]);

  // OpenRouter's chat completion takes the ratio in `image_config` and a `seed` of its own.
  bodies.length = 0;
  await connect("chat-modalities");
  const chat = await root.services.imagery.generatePicture(ask);
  expect(chat.warnings).toEqual([]);
  expect(bodies).toEqual([expect.objectContaining({ ["image_config"]: { ["aspect_ratio"]: RATIO }, seed: SEED })]);

  // The control: the same chat wire asked for neither sends neither, so both values above came from the caller.
  bodies.length = 0;
  await root.services.imagery.generatePicture(pictureRequest(principal));
  const unstated = JSON.stringify(bodies);
  for (const key of NO_CHANNEL_KEYS) {
    expect(unstated, `the unstated chat body carries no ${key}`).not.toContain(`"${key}"`);
  }
});

test("a portrait asked for at a ratio or a seed is a new picture, never the reused one", async () => {
  using wire = physicalExecution([CAPTION, CAPTION, CAPTION]);
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 3), providerFetch: wire.execute });
  const room = await policyRoom(root);
  for (let index = 0; index < 3; index += 1) {
    wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  }
  const portrait = {
    automationDepth: 0,
    signal: new AbortController().signal,
    caller: room.host,
    mode: CAPTION_MODE,
    subjectCharacterId: room.character.id,
    funder: ownFunderOf(room.host),
  } as const;
  expect((await root.services.imagery.generatePicture(portrait)).reused).toBe(false);
  expect((await root.services.imagery.generatePicture(portrait)).reused).toBe(true);
  expect((await root.services.imagery.generatePicture({ ...portrait, aspectRatio: RATIO })).reused).toBe(false);
  expect((await root.services.imagery.generatePicture({ ...portrait, seed: SEED })).reused).toBe(false);
});

test("a room picture asked for a ratio and a seed through chat tells the room once, naming both and what was asked, that the images API dropped them", async () => {
  using wire = physicalExecution([]);
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 3), providerFetch: wire.execute });
  const room = await policyRoom(root);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const warned: ChatBusEvent[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === room.chat.id && event.type === "warning") {
        warned.push(event);
      }
    }),
  );
  const caller = await root.internalCallerFor(room.host.userId);
  await caller.chat.generateImage({
    chatId: room.chat.id,
    mode: "free",
    prompt: "The orbital loom.",
    gallery: false,
    timeZone: UTC_TIME_ZONE,
    aspectRatio: RATIO,
    seed: SEED,
  });
  // The ratio and the seed are two fields of one wire's drop, so the room hears one warning that names both.
  expect(warned).toEqual([{ type: "warning", chatId: room.chat.id, code: WARNING_CODE.imageFeatureDropped, aspectRatio: RATIO, seed: SEED }]);
});

const EDIT_INSTRUCTION = "Keep her look, in the rain.";

test("an edit asked for a ratio and a seed carries them in a Google generation config, and states neither when the caller did not", async () => {
  const requests: Request[] = [];
  const pixels: { bytes: Uint8Array } = { bytes: new Uint8Array() };
  await using root = await nativeGoogleHarness({ requests, pixels, scripted: 2 });
  pixels.bytes = makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const principal = await root.requestPrincipalFor(root.ownerId);
  await bindNativeGoogleImage(root, principal, true);
  const edit = { caller: principal, source: { bytes: pixels.bytes }, instruction: EDIT_INSTRUCTION, signal: new AbortController().signal };

  const stated = await root.services.imagery.editImage({ ...edit, aspectRatio: RATIO, seed: SEED });
  expect(stated.warnings).toEqual([]);
  const withStated = nativeBodySchema.parse(await requests[0]?.json());
  expect(withStated.generationConfig.imageConfig?.aspectRatio).toBe(RATIO);
  expect(withStated.generationConfig.seed).toBe(SEED);

  // The control: the same edit asking for neither states no ratio and no seed, so the two values above came from the caller.
  await root.services.imagery.editImage(edit);
  const unstated = nativeBodySchema.parse(await requests[1]?.json());
  expect(unstated.generationConfig.imageConfig?.aspectRatio).toBeUndefined();
  expect(unstated.generationConfig).not.toHaveProperty("seed");
});
