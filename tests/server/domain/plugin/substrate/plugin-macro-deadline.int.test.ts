// A plugin macro that never answers holds none of its plugin's other macros: at its own share of the turn's macro
// deadline the host ends its invocation, so the next macro runs at once and renders, while the stalled one renders
// empty and reports its deadline. Without the host end, the sibling would wait behind the stalled call for the whole
// settlement wall and miss the turn.
// @subject packages/server/src/domain/plugin/substrate/plugin-macros.ts
// @subject packages/server/src/infra/plugin-host/port.ts
// @subject packages/server/src/infra/plugin-host/sandbox.ts
// @subject packages/server/src/infra/plugin-host/process-runtime.ts

import { spawn } from "node:child_process";
import { CHAT_INJECTION_POSITIONS } from "@orb/contracts/chat";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { LogLevel } from "@orb/contracts/settings";
import { expect, test } from "@orb/testkit/node";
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
  id: "omens",
  name: "Omens",
  version: "1.0.0",
  description: "Registers one macro that never answers and one that does.",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["chat.transform"],
});
const STALLED = "omen";
const ANSWERING = "sign";
const ANSWER = "lantern";
const ANSWERED_LOG = "sign answered";
// The stalled macro is registered first, so it holds the plugin's runtime when its sibling is asked.
const SOURCE = `const h = orb.host(1);
h.macros.register({ name: ${JSON.stringify(STALLED)}, description: "Never answers.", resolve: () => new Promise(() => {}) });
h.macros.register({ name: ${JSON.stringify(ANSWERING)}, description: "Answers at once.", resolve: () => { h.log.info(${JSON.stringify(ANSWERED_LOG)}); return ${JSON.stringify(ANSWER)}; } });`;
// The failure kind the plugin's server-log line carries for a macro its deadline ended.
const MACRO_DEADLINE_KIND = "macro-deadline";
const DEADLINE_LOG_LEVEL = "warn" satisfies LogLevel;
const REPLY = "The omens are read.";
// One small step of the harness scheduler per poll, slower than real time, so the sibling's share of the deadline is
// still open when the host has ended the stalled call, and the whole deadline passes well before the settlement wall
// a sibling queued behind the stalled call would wait for.
const TICK_MS = 10;
const POLL = { timeout: 20_000, interval: 25 } as const;

function completion(text: string): Response {
  const frames = [`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`, terminalSseLine(), "data: [DONE]"];
  return new Response(`${frames.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

test("a stalled plugin macro is ended at its share of the deadline and its sibling still renders", { tags: ["slow"] }, async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: REPLY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const generations: string[] = [];
  await using h = await createChatRoot({
    // The deadline line is a failed single call's, logged at warn, which the root keeps only at that level or below.
    server: { pluginSpawn: spawn, logLevel: DEADLINE_LOG_LEVEL },
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      generations.push(await request.text());
      return completion(REPLY);
    },
  });
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the composed room seated no character");
  }
  const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(MANIFEST, SOURCE, h.root.clock.now()), grant: [] });
  const pluginId = installed.outcome.id;
  await seedPluginGrant(h.root, { caller: h.owner, pluginId, grant: MANIFEST.capabilities, acknowledgedNetHosts: [], enable: true });
  const stalled = pluginMacroName(MANIFEST.id, STALLED);
  await h.caller.chat.setChatInjection({
    chatId: h.chatId,
    position: CHAT_INJECTION_POSITIONS[0],
    role: "system",
    depth: 0,
    order: 0,
    content: `Omen:[{{${stalled}}}] Sign:[{{${pluginMacroName(MANIFEST.id, ANSWERING)}}}]`,
  });

  const turn = h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: character.id });
  await expect
    .poll(() => {
      h.root.timers.advance(TICK_MS);
      return generations.length;
    }, POLL)
    .toBe(1);
  expect(await turn).toMatchObject({ aborted: false });

  // The sibling ran and rendered inside its own share; the stalled macro rendered empty.
  expect(generations[0]).toContain(`Omen:[] Sign:[${ANSWER}]`);
  expect((await h.root.services.plugin.getLog({ caller: h.owner, pluginId, limit: 10 })).map((line) => line.message)).toEqual([ANSWERED_LOG]);
  const reported = h.root.observability.logLines(100).filter((line) => line.includes(MACRO_DEADLINE_KIND));
  expect(reported).toHaveLength(1);
  expect(reported[0]).toContain(stalled);
});
