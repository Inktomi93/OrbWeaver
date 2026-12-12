// A game's model write path is judged on the route the selector sends a tool turn on, not on the room connection's first
// offered route. A server that answers chat completions without tools and Responses with them gives the game a tool
// writer; the same server with no route carrying tools leaves the trackers read-only.
// @subject packages/server/src/domain/rpg/tools/rounds/delivery.ts
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts
// @subject packages/server/src/domain/rpg/tools/rounds/round-connection.ts

import type { Principal } from "@orb/contracts/identity";
import type { DeclaredCapability, DeclaredRoute } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatId } from "@orb/kit/ids";
import { makePromptConfig } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot, ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, seedRecallRoom, seedRpgGame } from "@orb/testkit/node/composed";
import { coreDispatchRoom } from "../../../chat/engine/core-physical.ts";

const NO_TOOLS = { toolCarriage: "none" } as const;

// The room host's chat role bound to a row whose own server answers chat completions first and Responses second.
async function bindSplitRow(harness: ServerTestHarness, host: Principal, responsesCarriesTools: boolean): Promise<void> {
  const routes: DeclaredRoute[] = [
    { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: NO_TOOLS },
    ...(responsesCarriesTools ? [] : [{ route: { wire: "openai-compat", api: "responses", path: null }, features: NO_TOOLS } as const]),
  ];
  const row = await harness.services.connection.create({
    principal: host,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true, silencesProse: false } },
      server: { detectServer: false },
      ownRoutes: [
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
      ],
      routes,
    },
  });
  await harness.services.connection.setBinding({ principal: host, task: "chat", connectionId: row.id });
}

async function gameRoom(harness: ServerTestHarness): Promise<{ readonly host: Principal; readonly chatId: ChatId }> {
  const host = await harness.principalFor(harness.ownerId);
  const chatId = await seedRecallRoom(await harness.internalCallerFor(host.userId));
  await seedRpgGame(harness, { principal: host, chatId, mode: "lite" });
  return { host, chatId };
}

// Red on a first-route read: chat completions carries no tools, so the trackers read as read-only though every tool turn
// of the room goes to Responses.
test("a room whose first route carries no tools has a tool writer when its tool turns go to a route that does", async ({ harness }) => {
  const { host, chatId } = await gameRoom(harness);
  await bindSplitRow(harness, host, true);
  expect((await harness.services.rpg.getTrackerView({ principal: host, chatId })).trackersReadOnly).toBe(false);
});

test("a room whose every route withholds tools keeps its trackers read-only", async ({ harness }) => {
  const { host, chatId } = await gameRoom(harness);
  await bindSplitRow(harness, host, false);
  expect((await harness.services.rpg.getTrackerView({ principal: host, chatId })).trackersReadOnly).toBe(true);
});

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const RESPONSES_ROUTE = { wire: "openai-compat", api: "responses", path: null } as const;
const OWN_ROUTES: DeclaredCapability["ownRoutes"] = [
  { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
  { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
];

// A game room whose preset sends `params`, its host's chat role bound to a row of its own server's two routes. No state
// write dials: the reads below only judge the routes.
async function gameRoomOn(
  params: UserIntent,
  declared: Pick<DeclaredCapability, "generation" | "routes">,
  extractionMode: "cheap" | "folded",
): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await coreDispatchRoom(() => Promise.reject(new Error("a delivery read dialed the provider")), { promptConfig: makePromptConfig({ params }) }),
  );
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: false }, ownRoutes: OWN_ROUTES, ...declared },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, extractionMode });
  const lifetime = construction.move();
  return { ...h, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

// Chat completions takes no effort and writes prose beside tool calls; Responses takes the effort and goes mute under
// tools. A turn that states an effort goes to Responses, so its fold would trade the narrative for the state calls.
const EFFORT_MOVES_THE_FOLD: Pick<DeclaredCapability, "generation" | "routes"> = {
  generation: {
    input: ["text"],
    context: { window: 32_000 },
    tools: { parallel: true, silencesProse: false },
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  routes: [
    { route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false } } } },
    { route: RESPONSES_ROUTE, capability: { generation: { tools: { parallel: true, silencesProse: true } } } },
  ],
};

// Red when the fold verdict states no params: the turn's own effort moves it to the route that silences prose, and the
// room still reads Live.
test("a folded game's fold is judged with the params its character turn sends", async () => {
  await using stated = await gameRoomOn({ effort: "high" }, EFFORT_MOVES_THE_FOLD, "folded");
  expect((await stated.root.services.rpg.getGame({ principal: stated.owner, chatId: stated.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    fallbackReason: "local-engine-fold-guard",
  });
  // Control: the same room with no effort stated stays on chat completions, where the fold rides.
  await using unstated = await gameRoomOn({}, EFFORT_MOVES_THE_FOLD, "folded");
  expect((await unstated.root.services.rpg.getGame({ principal: unstated.owner, chatId: unstated.chatId })).effectiveDelivery).toMatchObject({
    path: "folded",
  });
});

/** Too small for any state round once its prompt and tools are in. */
const SMALL_WINDOW = 1000;

// Chat completions carries no tools for this model and has a small window; Responses carries them with a large one. The
// forced state round goes to Responses, and is priced against its window. Red on a first-route window: the room is told
// the round overflows a window it is never sent on.
test("a cheap game's state round is priced against the window of the route the round is sent on", async () => {
  await using h = await gameRoomOn(
    {},
    {
      generation: { input: ["text"], context: { window: 64_000 }, tools: { parallel: true, silencesProse: false } },
      routes: [{ route: CHAT_ROUTE, capability: { generation: { tools: null, context: { window: SMALL_WINDOW } } } }],
    },
    "cheap",
  );
  expect((await h.root.services.rpg.getGame({ principal: h.owner, chatId: h.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: null,
  });
  // Control: with the Responses window as small, the same round overflows it, and the room is told.
  await using small = await gameRoomOn(
    {},
    {
      generation: { input: ["text"], context: { window: SMALL_WINDOW }, tools: { parallel: true, silencesProse: false } },
      routes: [{ route: CHAT_ROUTE, capability: { generation: { tools: null } } }],
    },
    "cheap",
  );
  expect((await small.root.services.rpg.getGame({ principal: small.owner, chatId: small.chatId })).effectiveDelivery).toMatchObject({
    path: "tool-round",
    stateRoundOverflow: { windowTokens: SMALL_WINDOW },
  });
});
