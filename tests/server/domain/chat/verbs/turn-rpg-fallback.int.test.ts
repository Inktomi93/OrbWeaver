// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/server/src/domain/rpg/chat-ops/flush.ts

import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { coreFrame, coreSse } from "../engine/core-physical.ts";
import { TURN_SCENE_TOOL, turnRpgReply, turnRpgRoom, turnWireBody } from "./turn-rpg-physical.ts";

test("a withheld terminal channel and mounted-but-empty calls take distinguishable real state-round fallbacks", async () => {
  for (const guarded of [true, false]) {
    const wires: Awaited<ReturnType<typeof turnWireBody>>[] = [];
    await using h = await turnRpgRoom([
      async (request): Promise<Response> => {
        wires.push(await turnWireBody(request));
        return coreSse([
          coreFrame({ choices: [{ delta: { content: "The keeper reaches the next beat." } }] }),
          terminalSseLine({ usage: { promptTokens: 12, completionTokens: 8 } }),
        ]);
      },
      async (request): Promise<Response> => {
        wires.push(await turnWireBody(request));
        return turnRpgReply("", "Fallback observatory");
      },
    ]);
    if (guarded) {
      const connection = await h.root.services.connection.create({
        principal: h.owner,
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        credentialId: null,
        baseUrl: CORPUS_PROVIDER_ENDPOINT,
        model: CORPUS_TEXT_MODEL,
        declared: {
          kind: "generation",
          generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true, silencesProse: true } },
          server: { detectServer: false },
        },
      });
      await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
    }
    const params = { principal: h.owner, chatId: h.chatId };
    const sent = await h.root.services.chat.send({ ...params, content: "Reach the next beat." });
    expect(sent.aborted).toBe(false);
    expect(sent.messages.filter((message) => message.role === "assistant")).toMatchObject([{ content: "The keeper reaches the next beat.", toolCalls: [] }]);
    await h.root.settleBackground();
    expect(wires).toHaveLength(2);
    expect(wires[0]?.["tools"] === undefined).toBe(guarded);
    expect(JSON.stringify(wires[0]?.["tools"] ?? []).includes(TURN_SCENE_TOOL)).toBe(!guarded);
    expect(JSON.stringify(wires[1]?.["tools"])).toContain(TURN_SCENE_TOOL);
    expect((await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient).toMatchObject({
      location: "Fallback observatory",
    });
    expect(h.root.app.rpgTrace?.recent({ chatId: h.chatId }).map(({ event }) => event)).toContainEqual(
      expect.objectContaining({
        phase: "flush",
        path: "tool-round",
        fallbackReason: guarded ? "local-engine-fold-guard" : "no-terminal-calls",
      }),
    );
  }
});

// The row's one route compiles each tool strict and takes one strict tool per request, so it never takes the fold's state
// tools.
const ONE_STRICT_TOOL: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 32_000 },
    tools: { parallel: true, silencesProse: false },
    output: { structured: ["schema"], structuredLimits: { maxStrictTools: 1 } },
  },
  routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { strictJson: "default-on", structuredCarrier: "compiled" } }],
};

// The fold asks its route with the state tools it would send. A row whose strict-tool ceiling they break withholds the
// fold with a notice, the reply lands tool-less, and the post-commit round records the beat under its named fallback.
// Red on a route asked with a stand-in tool: the turn sends the state tools and fails whole as uncomposable.
test("a fold a strict-tool ceiling refuses is withheld with a notice, and the post-commit round records the beat", async () => {
  const wires: Awaited<ReturnType<typeof turnWireBody>>[] = [];
  await using h = await turnRpgRoom([
    async (request): Promise<Response> => {
      wires.push(await turnWireBody(request));
      return coreSse([
        coreFrame({ choices: [{ delta: { content: "The keeper reaches the next beat." } }] }),
        terminalSseLine({ usage: { promptTokens: 12, completionTokens: 8 } }),
      ]);
    },
    async (request): Promise<Response> => {
      wires.push(await turnWireBody(request));
      return coreSse([
        coreFrame({ choices: [{ delta: { content: JSON.stringify({ scene: { location: "Fallback observatory" } }) } }] }),
        terminalSseLine({ usage: { promptTokens: 12, completionTokens: 8 } }),
      ]);
    },
  ]);
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: false }, ...ONE_STRICT_TOOL },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const events: object[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        events.push(event);
      }
    }),
  );
  const params = { principal: h.owner, chatId: h.chatId };
  const sent = await h.root.services.chat.send({ ...params, content: "Reach the next beat." });
  expect(sent.messages.filter((message) => message.role === "assistant")).toMatchObject([{ content: "The keeper reaches the next beat." }]);
  expect(events).toContainEqual(expect.objectContaining({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.toolsWithheldByRoute }));
  await h.root.settleBackground();
  expect(wires).toHaveLength(2);
  expect(wires[0]?.["tools"]).toBeUndefined();
  // The round's state tools break the ceiling too, so it goes out as the structured extraction.
  expect(wires[1]?.["tools"]).toBeUndefined();
  expect(wires[1]?.["response_format"]).toMatchObject({ type: "json_schema" });
  expect((await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient).toMatchObject({
    location: "Fallback observatory",
  });
  expect(h.root.app.rpgTrace?.recent({ chatId: h.chatId }).map(({ event }) => event)).toContainEqual(
    expect.objectContaining({ phase: "flush", fallbackReason: "terminal-tools-withheld" }),
  );
  // The panel states the same: the room rounds a beat behind, and why.
  expect((await h.root.services.rpg.getGame({ ...params, signal: new AbortController().signal })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    fallbackReason: "terminal-tools-withheld",
  });
});
