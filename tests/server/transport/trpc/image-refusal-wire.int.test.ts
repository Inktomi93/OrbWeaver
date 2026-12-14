// @subject packages/server/src/transport/trpc/error-mapping.ts
// @subject packages/server/src/domain/imagery/verbs/generate-picture.ts
// An image request the planner refuses reaches the client as the refusal's causes under the failure's `data.detail`, so
// the toast can word each cause. The case runs the mounted `chat.generateImage` over the composed root against an image
// model whose row lists one ratio: the planner, the imagery verb, the executor and the error mapping are production, and
// the provider's transport is never reached.
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { IMAGE_REFUSAL_DETAIL_KEY, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { z } from "zod";
import { imageRefusalCausesOf } from "#client/features/imagery/lib/image-refusal.ts";

const GENERATE_IMAGE_ROUTE = "/api/trpc/chat.generateImage";
const LISTED_RATIO = "1:1";
const UNLISTED_RATIO = "16:9";
const failureSchema = z.looseObject({
  error: z.looseObject({ data: z.looseObject({ code: z.string(), detail: z.record(z.string(), z.unknown()).optional() }) }),
});

test("a ratio the image model does not list is refused on the wire with its cause, and a listed one is not", async () => {
  const reached: string[] = [];
  await using h = await createChatRoot({
    memoryEnabled: false,
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      // The model listings the root reads at boot answer nothing; an image POST is what the planner must keep from the wire.
      if (request.method === "POST") {
        reached.push(request.url);
      }
      return Promise.reject(new Error("the provider is not scripted"));
    },
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      physicalPeer: () => "127.0.0.1",
      env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENROUTER_PROVIDER_ID, key: "image-refusal-key" });
  const image = await h.caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "picture-maker",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["image"] }, image: { aspectRatios: [LISTED_RATIO] } },
      server: { detectServer: false },
      routes: [{ route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } }],
    },
  });
  await h.caller.connection.setBinding({ task: "generateImage", connectionId: image.id });
  const generate = async (aspectRatio: string): Promise<Response> =>
    await h.root.http.request(GENERATE_IMAGE_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
      body: JSON.stringify({ chatId: h.chatId, timeZone: UTC_TIME_ZONE, mode: "free", prompt: "The orbital loom.", aspectRatio }),
    });
  const detailOf = async (response: Response): Promise<Readonly<Record<string, unknown>> | undefined> =>
    failureSchema.parse(await response.json()).error.data.detail;

  const refused = await generate(UNLISTED_RATIO);
  expect(refused.status, await refused.clone().text()).toBe(HTTP_STATUS.badRequest);
  const detail = await detailOf(refused);
  expect(imageRefusalCausesOf((key) => (typeof detail?.[key] === "string" ? detail[key] : null))).toEqual(["ratio-unlisted"]);
  expect(reached).toEqual([]);

  // Positive control: the listed ratio passes the planner, so the failure that follows (the unscripted provider) states no
  // refusal cause, and the cause above was the ratio's.
  const accepted = await generate(LISTED_RATIO);
  expect(accepted.status).not.toBe(HTTP_STATUS.ok);
  expect((await detailOf(accepted))?.[IMAGE_REFUSAL_DETAIL_KEY]).toBeUndefined();
  expect(reached).not.toEqual([]);
});
