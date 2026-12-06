// @subject packages/server/src/domain/preset/verbs/resolve-effective.ts
// The preset readout previews the route the selector would send the next turn on, for the values the preset states over
// every offered route: a value only a later route carries moves the preview there, and the readout names that route.
// On DeepSeek's `auto` row a stated seed rides only a continue, so a send previews the plain chat route.
import type { ProviderDefInput } from "@orb/contracts/inference";
import { builtinProvider, providerDefSchema } from "@orb/contracts/inference";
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
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], features: { effort: "reasoning_effort" } },
    { wire: "anthropic-messages", apis: ["anthropic-messages"], path: "/anthropic" },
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

test("DeepSeek auto: a stated seed rides only a continue, so the readout previews a send on the plain chat route", async () => {
  await using h = await coreHttpRoom([], {
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === DEEPSEEK_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
      },
    },
  });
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

  const seeded = await readoutFor(h, { reasoningSeed: "AUTHORED-SEED-TEXT" });
  // The seed control is carried on the connection, by the /beta route's continue.
  expect(seeded.carriage.controls.reasoningSeed).toMatchObject({ status: "carried" });
  // A send ends on no assistant row, so every route drops the seed and row order keeps the preview on plain chat.
  expect([seeded.route.api, seeded.route.path]).toEqual(["chat-completions", null]);
});
