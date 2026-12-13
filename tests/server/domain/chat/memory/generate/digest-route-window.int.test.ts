// @subject packages/server/src/domain/chat/memory/generate/digests.ts
// @subject packages/server/src/domain/chat/verbs/runtime-inference.ts
// A live memory digest is fitted to the window of the route its summarize call goes out on, asked with the names that
// call states. A slop list becomes bias only beside names, and the bias can move the route, so a window asked without
// them can be another route's.

import { createCharacterSchema } from "@orb/contracts/character";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { DIALECT, WIRE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SUMMARIZE_TRANSCRIPT_MARKER,
  summaryReply,
} from "@orb/testkit/node/composed";

const SLOP_LIST = "Tells";
const SLOP_PHRASE = "shiver";
/** Chat completions' window: too small for the long reply beside the digest's system prompt and output reserve. */
const CHAT_WINDOW = 2000;
const LONG_REPLY_MARK = "The ledger of the lamplighters";
const LONG_REPLY = `${LONG_REPLY_MARK} ${"names every lantern lit along the river walk tonight, ".repeat(220)}`;
const SHORT_REPLY = "The light finds the river.";
const BIAS_SAMPLING = { temperature: { min: 0, max: 2 }, logitBias: true } as const;
const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const RESPONSES_ROUTE = { wire: "openai-compat", api: "responses", path: null } as const;

// An own server answering two protocols: chat completions spells word bias, takes no effort and has the small window;
// Responses takes the effort, spells no bias and has a large window. A call whose slop list becomes bias goes to chat
// completions.
const SPLIT_ROW: DeclaredCapability = {
  kind: "generation",
  generation: {
    input: ["text"],
    context: { window: 64_000 },
    sampling: BIAS_SAMPLING,
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
  },
  server: { detectServer: false },
  ownRoutes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
  ],
  routes: [
    { route: CHAT_ROUTE, capability: { generation: { reasoning: { mode: "none", enabled: false }, context: { window: CHAT_WINDOW } } } },
    { route: RESPONSES_ROUTE, capability: { generation: { sampling: { ...BIAS_SAMPLING, logitBias: false } } } },
  ],
};

function field(body: JsonValue | undefined, key: string): JsonValue | undefined {
  return body !== null && body !== undefined && typeof body === "object" && !Array.isArray(body) ? body[key] : undefined;
}

// The digest states the room's names, so its slop list becomes bias and the call goes out on chat completions; the block
// is fitted to that route's window, which drops the long reply. Red on a nameless window read: the list never becomes
// bias there, the block is fitted to Responses' window, and the digest sent on chat completions carries the long reply.
test("a live digest is fitted to the window of the route its summarize call is sent on", async () => {
  using plan = finiteReplies("digest window", [LONG_REPLY, SHORT_REPLY]);
  const digests: { readonly path: string; readonly body: JsonValue }[] = [];
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: (body): string =>
      body.includes(SUMMARIZE_TRANSCRIPT_MARKER) ? summaryReply({ anchor: "River light", facts: "Aria lights the river.", keywords: ["river"] }) : plan.take(),
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        const text = await request.clone().text();
        if (text.includes(SUMMARIZE_TRANSCRIPT_MARKER)) {
          digests.push({ path: new URL(request.url).pathname, body: jsonValueSchema.parse(JSON.parse(text)) });
        }
      }
      return await physical.execute(request);
    },
    memoryEnabled: true,
    memoryDefaults: { mode: "mixA", blockSize: 2, verbatimWindow: 0, maxTier: 0 },
    characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "A lamplighter." })],
  });
  await h.caller.wordLists.create({ name: SLOP_LIST, effect: WORD_EFFECT_DEFAULT, entries: [SLOP_PHRASE] });
  const utility = await h.caller.preset.create({
    name: "Biased Utility",
    kind: "custom",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { ...DEFAULT_PROMPT_CONFIG.params, effort: "high", slopList: SLOP_LIST } },
  });
  await h.caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: { kind: "preset", presetId: utility.id } } });
  const bindings = await h.root.services.connection.listBindings({ signal: new AbortController().signal, principal: h.owner });
  // The room's text connection serves both the turn and the summarizer; the embedder stays as it is.
  const connectionId = bindings.find(({ task }) => task === "chat")?.binding?.connectionId;
  if (connectionId === undefined || connectionId === null) {
    throw new Error("the memory room has no chat connection");
  }
  await h.root.services.connection.update({ principal: h.owner, connectionId, patch: { declared: SPLIT_ROW } });
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the memory room has no character");
  }
  for (let turn = 0; turn < 2; turn += 1) {
    expect((await h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: character.id })).aborted).toBe(false);
    await h.root.settleBackground();
  }

  expect(digests.length).toBeGreaterThan(0);
  for (const { path, body } of digests) {
    // The bias rides, so the call went out on the route that spells it.
    expect(path).toMatch(/\/chat\/completions$/u);
    expect(field(body, "logit_bias")).toBeDefined();
    // Control: the block's short reply is summarized, so only the fit left the long one out.
    expect(JSON.stringify(body)).toContain(SHORT_REPLY);
    expect(JSON.stringify(body)).not.toContain(LONG_REPLY_MARK);
  }
});
