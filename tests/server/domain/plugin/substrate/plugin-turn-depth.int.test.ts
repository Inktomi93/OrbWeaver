// A plugin macro and a plugin prompt transform run at the cascade depth of the turn that resolves them, so what their
// guest writes stamps one deeper than that turn. A room whose every committed reply starts another turn climbs depths 0
// to the hard cap, and the library write each turn's guest makes arrives one deeper than its turn: the ones at the cap
// are refused by a witness rule on those writes, where a guest run as a cascade root would raise every write at depth 1.
// @subject packages/server/src/domain/plugin/substrate/plugin-macros.ts
// @subject packages/server/src/domain/plugin/verbs/registrar-ops.ts
// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/server/src/domain/chat/substrate/prompt-transforms.ts

import { spawn } from "node:child_process";
import type { AutomationFireOutcome } from "@orb/contracts/automation";
import { AUTOMATION_DEPTH_HARD_CAP, CHAT_INJECTION_POSITIONS } from "@orb/contracts/chat";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  makePluginBundle,
  seedInstalledPlugin,
  seedPluginGrant,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { pluginMacroName } from "#server/domain/plugin/substrate/plugin-macros.ts";

const MANIFEST = pluginManifestSchema.parse({
  id: "stamper",
  name: "Stamper",
  version: "1.0.0",
  description: "Writes one library card each time a turn asks it to resolve.",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["chat.transform", "character.ingest", "storage.kv"],
});
const MACRO = "stamp";
const STAMP = "Stamp";
const WITNESS_KEY = "library-writes";
const REPLY = "Understood.";
// Each call ingests a card no earlier call made: the counter lives in the plugin's own storage.
const STAMP_BODY = `const n = Number((await h.storage.get("n")) ?? "0") + 1;
    await h.storage.set("n", String(n));
    await h.character.ingest({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: { name: ${JSON.stringify(STAMP)} + " " + n, description: "A stamp.", personality: "", scenario: "", first_mes: "", mes_example: "" },
    });`;
const MACRO_SOURCE = `const h = orb.host(1);
h.macros.register({ name: ${JSON.stringify(MACRO)}, description: "Stamps a card.", resolve: async () => {
    ${STAMP_BODY}
    return "stamped";
} });`;
const TRANSFORM_SOURCE = `const h = orb.host(1);
h.transforms.register({ name: "stamp", point: "assembled_dynamic", apply: async ({ draft }) => {
    ${STAMP_BODY}
    return draft;
} });`;
const DEPTH_REFUSED = "depth_refused" satisfies AutomationFireOutcome;
const FIRED = "fired" satisfies AutomationFireOutcome;

function completion(text: string): Response {
  const frames = [`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`, terminalSseLine(), "data: [DONE]"];
  return new Response(`${frames.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

/** The fire outcomes of the witness rule, which sees every library write the stampers make, in depth order. */
async function witnessOutcomes(h: ChatRoot, source: string, prepare?: (h: ChatRoot) => Promise<void>): Promise<readonly string[]> {
  const { root, owner, chatId } = h;
  const installed = await seedInstalledPlugin(root, { caller: owner, bundle: makePluginBundle(MANIFEST, source, root.clock.now()), grant: [] });
  await seedPluginGrant(root, { caller: owner, pluginId: installed.outcome.id, grant: MANIFEST.capabilities, acknowledgedNetHosts: [], enable: true });
  await prepare?.(h);
  // Every committed reply starts the next turn, one cascade level deeper, until the hard cap refuses it.
  const relay = await root.services.automation.createRule({
    principal: owner,
    timeZone: UTC_TIME_ZONE,
    chatId,
    name: "Every reply starts a turn",
    trigger: { bus: "chat", type: "messageCommitted" },
    matchAutomationEvents: true,
    actions: [{ type: "trigger_turn", confirmFirst: false }],
  });
  await root.services.automation.setRuleEnabled({ principal: owner, ruleId: relay.id, enabled: true });
  const witness = await root.services.automation.createRule({
    principal: owner,
    timeZone: UTC_TIME_ZONE,
    chatId: null,
    name: "Library witness",
    trigger: { bus: "domain", type: "character.updated" },
    matchAutomationEvents: true,
    actions: [{ type: "set_variable", scope: "global", key: WITNESS_KEY, op: "inc" }],
  });
  await root.services.automation.setRuleEnabled({ principal: owner, ruleId: witness.id, enabled: true });

  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the composed room seated no character");
  }
  await root.services.chat.forceCharacterTurn({ principal: owner, chatId, characterId: character.id });
  await root.settleBackground();
  return (await root.services.automation.listFires({ principal: owner, ruleId: witness.id })).map((fire) => fire.outcome);
}

async function stampedRoom(): Promise<ChatRoot> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: REPLY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    server: { pluginSpawn: spawn },
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      return completion(REPLY);
    },
  });
}

// The turns run at depths 0 through the cap, and the write each makes lands one deeper: a write below the cap fires the
// witness, and one at or past it is refused.
const EXPECTED_OUTCOMES = Array.from({ length: AUTOMATION_DEPTH_HARD_CAP + 1 }, (_, turnDepth) =>
  turnDepth + 1 < AUTOMATION_DEPTH_HARD_CAP ? FIRED : DEPTH_REFUSED,
).toSorted();

test("a plugin macro's library write stamps one deeper than the turn that resolved it, so the cascade stops at the cap", { tags: ["slow"] }, async () => {
  await using h = await stampedRoom();
  const outcomes = await witnessOutcomes(h, MACRO_SOURCE, async ({ caller, chatId }) => {
    await caller.chat.setChatInjection({
      chatId,
      position: CHAT_INJECTION_POSITIONS[0],
      role: "system",
      depth: 0,
      order: 0,
      content: `{{${pluginMacroName(MANIFEST.id, MACRO)}}}`,
    });
  });
  expect(outcomes.toSorted()).toEqual(EXPECTED_OUTCOMES);
});

test("a plugin prompt transform's library write stamps one deeper than the turn it runs in, so the cascade stops at the cap", { tags: ["slow"] }, async () => {
  await using h = await stampedRoom();
  const outcomes = await witnessOutcomes(h, TRANSFORM_SOURCE);
  expect(outcomes.toSorted()).toEqual(EXPECTED_OUTCOMES);
});
