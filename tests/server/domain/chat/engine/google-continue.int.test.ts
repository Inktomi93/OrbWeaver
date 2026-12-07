// A native Gemini reply cut at its output cap is extended by the chat continue into one message that says the cap was
// reached. Gemini 3.1 Flash-Lite takes the cut reply as a trailing model row and extends it; Gemini 4 refuses a model-row
// tail, so its continue asks again in a user row. Production entry: `chat.send` then `chat.continueTurn` on a composed
// chat root over the native `streamGenerateContent` stream. Layer: domain integration. Red: a continue whose stored
// sidecar is only the continue call's, so the continued reply reads as never capped.
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/contracts/src/chat/messages.ts
// @subject packages/inference/src/backends/google/chat.ts
import { modelIdSchema } from "@orb/contracts/inference";
import { makePromptConfig, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { createChatRoot, readRoomCanon, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { z } from "zod";

const GOOGLE_STREAM_PATH = ":streamGenerateContent";
const CUT = "The lamp flickered and the";
const REST = " door swung open.";
const USAGE = { promptTokenCount: 9, candidatesTokenCount: 6, totalTokenCount: 15 };

interface Route {
  readonly model: string;
  // The role of the last row the continue sends: the cut reply itself, or the continue nudge.
  readonly tailRole: "model" | "user";
}

// Gemini 3.1 Flash-Lite stays: it is the id that continues a model-row tail; Gemini 3.5 Flash-Lite and Gemini 4 refuse one.
const ROUTES: readonly Route[] = [
  { model: "gemini-3.1-flash-lite", tailRole: "model" },
  { model: "gemini-4-hydrogen", tailRole: "user" },
];

function googleReply(text: string, finishReason: "MAX_TOKENS" | "STOP"): Response {
  const frames = [{ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason }], usageMetadata: USAGE }];
  return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

interface GoogleRoom {
  readonly h: ChatRoot;
  readonly bodies: unknown[];
}

async function googleRoom(model: string, replies: readonly Response[]): Promise<GoogleRoom & AsyncDisposable> {
  const bodies: unknown[] = [];
  const queue = [...replies];
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      promptConfig: makePromptConfig({ params: {} }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "POST" || !new URL(request.url).pathname.endsWith(GOOGLE_STREAM_PATH)) {
          return new Response(null, { status: 404 });
        }
        bodies.push(await request.json());
        return present(queue.shift());
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "google", key: "controlled-continue-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "google",
    credentialId: credential.id,
    baseUrl: null,
    model: modelIdSchema.parse(model),
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const lifetime = construction.move();
  return { h, bodies, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

// The part of Gemini's request body this suite reads: the role of each row it sent.
const sentRowsSchema = z.object({ contents: z.array(z.object({ role: z.string() })) });

function lastRowRole(body: unknown): string | undefined {
  return sentRowsSchema.parse(body).contents.at(-1)?.role;
}

test.for(ROUTES)("a $model reply cut at its output cap is continued into one message that says the cap was reached", async (route) => {
  await using room = await googleRoom(route.model, [googleReply(CUT, "MAX_TOKENS"), googleReply(REST, "STOP")]);
  const { h } = room;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Tell me what you see." });
  const reply = present(sent.messages.findLast(({ role }) => role === "assistant"));
  expect(reply).toMatchObject({ finishReason: "length", outputCapReached: false });

  await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  await h.root.settleBackground();

  const assistants = (await readRoomCanon(h.root, h.owner, h.chatId)).filter(({ role }) => role === "assistant");
  expect(assistants).toHaveLength(1);
  const continued = present(assistants.at(0));
  expect(continued.id).toBe(reply.id);
  expect(continued.content.startsWith(CUT)).toBe(true);
  expect(continued.content.endsWith(REST.trim())).toBe(true);
  expect(continued).toMatchObject({ finishReason: "stop", outputCapReached: true, hasContinuation: true });
  expect(room.bodies).toHaveLength(2);
  expect(lastRowRole(room.bodies.at(1))).toBe(route.tailRole);
});
