// A game's model write path is judged on the route the selector sends a tool turn on, not on the room connection's first
// offered route. A server that answers chat completions without tools and Responses with them gives the game a tool
// writer; the same server with no route carrying tools leaves the trackers read-only.
// @subject packages/server/src/domain/rpg/tools/rounds/delivery.ts
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts

import type { Principal } from "@orb/contracts/identity";
import type { DeclaredRoute } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, seedRecallRoom, seedRpgGame } from "@orb/testkit/node/composed";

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
