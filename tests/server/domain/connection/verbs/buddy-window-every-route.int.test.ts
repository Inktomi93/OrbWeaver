// The buddy role's stated-window check covers every route the familiar may be sent on. The familiar's turn goes out on
// the route its preset and tools choose, which a binding write does not read, so a row whose first route states a
// window while another route only guesses one is refused, naming the guess.
// @subject packages/server/src/domain/connection/verbs/bindings.ts

import type { DeclaredCapability } from "@orb/contracts/inference";
import { BUDDY_TASK, CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID, DIALECT, GENERATION_FLOOR, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const STATED_WINDOW = 32_000;

// A tool-calling row of its own server's chat completions and Responses routes. `rowWindow` is the window every route
// inherits; chat completions states its own.
async function splitRow(caller: Caller, rowWindow: number | null): Promise<UserConnectionId> {
  const declared: DeclaredCapability = {
    kind: "generation",
    server: { detectServer: false },
    generation: { tools: { parallel: false }, ...(rowWindow === null ? {} : { context: { window: rowWindow } }) },
    ownRoutes: [
      { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
      { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
    ],
    routes: [{ route: CHAT_ROUTE, capability: { generation: { context: { window: STATED_WINDOW } } } }],
  };
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared,
  });
  return row.id;
}

// Red on a first-route read: chat completions states its window, so the role binds though Responses runs on a guess.
test("a row whose first route states a window but another route guesses one cannot take the buddy role", async ({ harness }) => {
  await (await harness.internalCallerFor(harness.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await harness.internalCallerFor(harness.ownerId);
  await caller.buddy.hatch({ grants: [], connectionId: await splitRow(caller, STATED_WINDOW) });

  const guessing = await splitRow(caller, null);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: guessing })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.windowGuessed },
    message: expect.stringContaining(String(GENERATION_FLOOR.context.window)),
  });
  // Control: the same row with every route stating a window binds.
  const stated = await splitRow(caller, STATED_WINDOW);
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: stated });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: stated } });
});
