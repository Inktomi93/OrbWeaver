// @subject packages/server/src/domain/preset/verbs/resolve-effective.ts
// The preset readout previews the route the selector would send the next turn on, for the values the preset states over
// every offered route: a value only a later route carries moves the preview there, and the readout names that route.
// On DeepSeek's `auto` row a stated seed rides only a continue, so a send previews the plain chat route.
import type { ProviderDefInput } from "@orb/contracts/inference";
import { builtinProvider, DIALECT, EFFORT_SPELLING, providerDefSchema, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { coreHttpRoom } from "../../chat/engine/core-physical.ts";

const LOCAL_BASE = "http://127.0.0.1:9999/v1";

/** A server whose chat-completions route spells the effort word, which has no display channel, and whose
 *  Anthropic Messages route spells the thinking display. */
const DISPLAY_SPLIT: ProviderDefInput = {
  id: "display-split",
  label: "Display split",
  auth: "endpoint",
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], features: { effort: EFFORT_SPELLING.reasoningEffort } },
    { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: "/anthropic" },
  ],
};

const DEEPSEEK = "deepseek";
const DEEPSEEK_HOST = new URL(builtinProvider(DEEPSEEK)?.baseUrl ?? "").hostname;

async function readoutFor(h: ChatRoot, params: UserIntent): Promise<Awaited<ReturnType<ChatRoot["caller"]["preset"]["resolveEffective"]>>> {
  const preset = await h.caller.preset.create({
    name: "Readout",
    kind: "custom",
    config: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, ...params } }),
  });
  return await h.caller.preset.resolveEffective({ id: preset.id });
}

test("a value only a later route carries moves the readout's preview to that route, and the readout names it", async () => {
  await using h = await coreHttpRoom([]);
  await h.root.services.connection.createAdminProvider({ principal: h.owner, provider: providerDefSchema.parse(DISPLAY_SPLIT) });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: DISPLAY_SPLIT.id,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "display-model",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "high"], displayModes: ["summarized"] } },
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  const displayed = await readoutFor(h, { thinkingDisplay: "summarized" });
  expect([displayed.route.api, displayed.route.path]).toEqual(["anthropic-messages", "/anthropic"]);
  // Control: with no display stated, nothing is given up on the first route, so the readout previews it.
  const plain = await readoutFor(h, {});
  expect([plain.route.api, plain.route.path]).toEqual(["chat-completions", null]);
});

/** The room options that let a DeepSeek connection resolve its host. */
const DEEPSEEK_ROOM = {
  server: {
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: {
      resolver: (host: string): Promise<readonly string[]> =>
        host === DEEPSEEK_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
    },
  },
};

/** Bind the room's chat role to a DeepSeek connection on its `auto` row. */
async function bindDeepseek(h: ChatRoot): Promise<void> {
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: DEEPSEEK, key: "synthetic-deepseek-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: DEEPSEEK,
    credentialId: credential.id,
    baseUrl: null,
    model: "deepseek-flash",
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

test("DeepSeek: a thinking budget the preset dialed shows no reading and its control refused, beside the effort that does ride", async () => {
  await using h = await coreHttpRoom([], DEEPSEEK_ROOM);
  await bindDeepseek(h);

  const readout = await readoutFor(h, { effort: "high", thinkingBudgetTokens: 1500 });
  // DeepSeek states no budget field, so the budget resolves to nothing and no route carries its control.
  expect(readout.knobs.thinkingBudgetTokens).toBeUndefined();
  expect(readout.carriage.controls.thinkingBudgetTokens).toEqual({ status: "refused", code: "model-unstated" });
  // The control: the effort beside it is read back and carried, so the empty budget row is the budget's own.
  expect(readout.knobs.effort).toMatchObject({ value: "high", provenance: "explicit" });
  expect(readout.carriage.controls.effort).toMatchObject({ status: "carried" });

  // A budget alone must not become an effort the preset never stated: the readout previews the turn, which sends the budget
  // nowhere and no level in its place, so it reads what a preset with neither does. The control above is the stated effort.
  const budgetOnly = await readoutFor(h, { thinkingBudgetTokens: 1500 });
  const neither = await readoutFor(h, {});
  expect(budgetOnly.knobs.thinkingBudgetTokens).toBeUndefined();
  expect(budgetOnly.knobs.effort).toEqual(neither.knobs.effort);
  expect(neither.knobs.effort).toMatchObject({ provenance: "modelDefault" });
});

test("DeepSeek auto: a stated seed rides only a continue, so the readout previews a send on the plain chat route", async () => {
  await using h = await coreHttpRoom([], DEEPSEEK_ROOM);
  await bindDeepseek(h);

  const seeded = await readoutFor(h, { reasoningSeed: "AUTHORED-SEED-TEXT" });
  // The seed control is carried on the connection, by the /beta route's continue.
  expect(seeded.carriage.controls.reasoningSeed).toMatchObject({ status: "carried" });
  // A send ends on no assistant row, so every route drops the seed and row order keeps the preview on plain chat.
  expect([seeded.route.api, seeded.route.path]).toEqual(["chat-completions", null]);
});
