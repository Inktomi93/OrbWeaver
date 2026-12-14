// @subject packages/server/src/domain/chat/engine/recover-narrative.ts
// @subject packages/server/src/domain/rpg/chat-ops/flush.ts
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { resolveProseText } from "@orb/contracts/prose";
import { jsonValueSchema } from "@orb/kit/json";
import { makePromptConfig, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, readRoomCanon } from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { SETTINGS_ADJUSTED_CODE } from "#contracts/chat/bus.ts";
import { CHAT_OP_CODES } from "#server/domain/chat/contract/errors.ts";
import type { RPG_TOOL_ROUND_TOOL_NAMES } from "#server/domain/rpg/substrate/extraction.ts";
import type { CoreWireReply } from "./core-physical.ts";
import { coreFrame, coreHttpRoom, coreSse } from "./core-physical.ts";

const SCENE_TOOL = "update_scene" satisfies (typeof RPG_TOOL_ROUND_TOOL_NAMES)[number];

/** A model that accepts a tail prefill, so a turn that carries tools has one to stand down. */
const PREFILL_TURNS = { assistantPrefill: true, midConversationSystem: true, historySystemRows: true } as const;

async function foldedRoom(replies: readonly CoreWireReply[], options: { readonly prefill?: boolean; readonly params?: UserIntent } = {}): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await coreHttpRoom(replies, {
      server: { logLevel: "warn" },
      ...(options.params === undefined ? {} : { promptConfig: makePromptConfig({ params: options.params }) }),
    }),
  );
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        ...(options.prefill === true ? { turns: PREFILL_TURNS } : {}),
      },
      server: { detectServer: false },
      ...(options.prefill === true
        ? {
            routes: [
              { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
              { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
            ],
          }
        : {}),
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, extractionMode: "folded" });
  const lifetime = construction.move();
  return { ...h, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

test("a real folded game recovers its prose once, keeps the first pass's state and sends the recovery tool-less", async () => {
  let calls = 0;
  await using h = await foldedRoom([
    (): Response => {
      calls += 1;
      return coreSse([
        coreFrame({
          choices: [
            {
              delta: {
                ["tool_calls"]: [
                  { index: 0, id: "scene-1", type: "function", function: { name: SCENE_TOOL, arguments: JSON.stringify({ location: "The observatory" }) } },
                ],
              },
            },
          ],
        }),
        terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 10, completionTokens: 4 } }),
      ]);
    },
    async (request): Promise<Response> => {
      calls += 1;
      const body = jsonValueSchema.parse(JSON.parse(await request.clone().text()));
      if (body === null || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body["messages"])) {
        throw new Error("the recovery has no native message list");
      }
      expect(body["tools"]).toBeUndefined();
      const tail = body["messages"].at(-1);
      if (tail === null || typeof tail !== "object" || Array.isArray(tail)) {
        throw new Error("the recovery has no native tail message");
      }
      expect(tail["role"]).toBe("user");
      expect(JSON.stringify(tail["content"])).toContain(resolveProseText("chat.recovery.narrativeContinuation", {}));
      return coreSse([
        coreFrame({ choices: [{ delta: { content: "The keeper reaches the observatory." } }] }),
        terminalSseLine({ usage: { promptTokens: 12, completionTokens: 8 } }),
      ]);
    },
  ]);
  const outcome = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  expect(outcome.aborted).toBe(false);
  expect(outcome.messages).toMatchObject([{ role: "assistant", content: "The keeper reaches the observatory." }]);
  expect(outcome.messages[0]?.toolCalls ?? []).toEqual([]);
  await h.root.settleBackground();
  expect(await h.root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).toMatchObject({
    ambient: { location: "The observatory" },
  });
  expect(calls).toBe(2);
  const logs = h.root.observability.logLines(100).filter((line) => line.includes(h.chatId));
  expect(logs.some((line) => line.includes('"event":"chat.generation.recovering"'))).toBe(true);
  expect(nonEmpty(logs).some((line) => line.includes('"event":"chat.generation.empty"'))).toBe(false);
});

// The first pass carried the tools, so it stood the tail prefill down and said so; the tool-less recovery pass
// honors the prefill and raises nothing. The notice belongs to the turn, so the recovered turn must still carry it.
test("a recovered turn keeps the first pass's notice that its tail prefill was stood down", async () => {
  await using h = await foldedRoom(
    [
      (): Response =>
        coreSse([
          coreFrame({
            choices: [
              {
                delta: {
                  ["tool_calls"]: [
                    { index: 0, id: "scene-1", type: "function", function: { name: SCENE_TOOL, arguments: JSON.stringify({ location: "The observatory" }) } },
                  ],
                },
              },
            ],
          }),
          terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 10, completionTokens: 4 } }),
        ]),
      (): Response =>
        coreSse([
          coreFrame({ choices: [{ delta: { content: "The keeper reaches the observatory." } }] }),
          terminalSseLine({ usage: { promptTokens: 12, completionTokens: 8 } }),
        ]),
    ],
    { prefill: true },
  );
  await h.root.services.chat.setChatInjection({
    principal: h.owner,
    chatId: h.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });
  const adjustments: string[] = [];
  const unsubscribe = h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === h.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      adjustments.push(event.adjustment);
    }
  });
  try {
    const outcome = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
    expect(outcome.messages).toMatchObject([{ role: "assistant", content: "The keeper reaches the observatory." }]);
    await h.root.settleBackground();
  } finally {
    unsubscribe();
  }
  expect(adjustments).toContain(WARNING_CODE.tailPrefillSuppressedByTools);
  expect(adjustments).not.toContain(WARNING_CODE.prefillSuppressedByTools);
  // A degrade both passes raised is one notice, not two.
  expect(new Set(adjustments).size).toBe(adjustments.length);
});

const EMPTY_RPG_ROWS = [
  { label: "a second empty pass", calls: true, finishReason: "tool_calls", expectedCalls: 2, detail: "tool calls and no story text" },
  { label: "no terminal calls", calls: false, finishReason: "stop", expectedCalls: 1, detail: "returned no text" },
  { label: "a length-cut empty pass", calls: false, finishReason: "length", expectedCalls: 1, detail: "output limit of 4096 tokens" },
] as const;

test.for(EMPTY_RPG_ROWS)("a real folded game refuses $label without a recovery loop or staged state leak", async (row) => {
  let requests = 0;
  const empty = (): Response => {
    requests += 1;
    return coreSse([terminalSseLine({ finishReason: row.finishReason, usage: { promptTokens: 10, completionTokens: 4 } })]);
  };
  const first = (): Response => {
    requests += 1;
    return coreSse([
      coreFrame({
        choices: [
          {
            delta: {
              ["tool_calls"]: [
                {
                  index: 0,
                  id: "refused-scene",
                  type: "function",
                  function: { name: SCENE_TOOL, arguments: JSON.stringify({ location: "An uncommitted observatory" }) },
                },
              ],
            },
          },
        ],
      }),
      terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 10, completionTokens: 4 } }),
    ]);
  };
  await using h = await foldedRoom(row.calls ? [first, empty] : [empty], { params: { maxOutputTokens: 4096 } });
  const outer = `controlled-core-rpg-abort:${h.chatId}`;
  const beforeTraces = new Set(h.root.observability.traces(100).map((trace) => trace.requestId));
  const generating = h.root.observability.inRequestSpan(outer, "controlled public folded generation", () =>
    h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId }),
  );
  await expect(generating).rejects.toMatchObject({ code: CHAT_OP_CODES.emptyGeneration });
  await expect(generating).rejects.toThrow(row.detail);
  await h.root.settleBackground();
  expect(requests).toBe(row.expectedCalls);
  expect(await readRoomCanon(h.root, h.owner, h.chatId)).toEqual([]);
  expect((await h.root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })).ambient).toBeNull();
  const logs = h.root.observability.logLines(100).filter((line) => line.includes(h.chatId));
  expect(logs.some((line) => line.includes('"event":"chat.generation.empty"'))).toBe(true);
  expect(logs.some((line) => line.includes('"event":"chat.generation.recovering"'))).toBe(row.calls);
  expect(logs.some((line) => line.includes('"event":"chat.generation.recoveryFailed"'))).toBe(row.calls);
  expect(nonEmpty(logs).some((line) => line.includes("turn-abort staging clear failed"))).toBe(false);
  const abortTraces = h.root.observability
    .traces(100)
    .filter(
      (trace) =>
        !beforeTraces.has(trace.requestId) && trace.rootName === "rpg.turnAborted" && trace.spans.some((span) => span.attributes["chatId"] === h.chatId),
    );
  expect(abortTraces).toHaveLength(1);
  expect(abortTraces[0]).toMatchObject({ status: "ok", requestId: expect.stringMatching(/^rpg-turn-abort:/u) });
  expect(present(abortTraces[0]).requestId).not.toBe(outer);
  expect(abortTraces[0]?.spans.find((span) => span.name === "rpg.turnAborted")?.parentSpanId).toBeUndefined();
});
