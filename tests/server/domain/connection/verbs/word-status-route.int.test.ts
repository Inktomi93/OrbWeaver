// The word-list status pane reads each entry on the route the owner's Chat turn carrying it is sent on (D358), with the
// predicates the turn itself uses, never on the Chat connection's first offered route.
// @subject packages/server/src/domain/connection/verbs/resolve.ts
// @subject packages/inference/src/roles/runtime-reads.ts

import type { DeclaredCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DIALECT, WIRE } from "@orb/contracts/inference";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

const ENTRY = { phrase: "shiver", effect: WORD_EFFECT_DEFAULT };

// A Chat row of its own server's Responses and chat completions routes, Responses first; Responses takes no word bias,
// and `chatBias` says whether chat completions does.
async function bindChatRow(caller: Caller, chatBias: boolean): Promise<void> {
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const sampling = { temperature: { min: 0, max: 2 } };
  const declared: DeclaredCapability = {
    kind: "generation",
    server: { detectServer: false },
    generation: { input: ["text"], context: { window: 32_000 }, sampling: { ...sampling, logitBias: false } },
    ownRoutes: [
      { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
    ],
    routes: [{ route: route("chat-completions"), capability: { generation: { sampling: { ...sampling, logitBias: chatBias } } } }],
  };
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

// Red on a first-route read: Responses takes no word bias, so the pane says the entry is not taken, though the turn
// carrying it goes out on chat completions, which spells it.
test("an entry the first route cannot take reads as the route its turn is sent on takes it", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  await bindChatRow(caller, true);
  const [status] = (await caller.wordLists.status({ entries: [ENTRY] })).entries;
  // The corpus server has no tokenizer, so the bias chat completions takes is spelled for no token.
  expect(status).toEqual({ phrase: ENTRY.phrase, route: "unused", reason: "not-tokenized" });

  // Control: where no offered route spells word bias, the pane says the entry is not taken.
  await bindChatRow(caller, false);
  expect((await caller.wordLists.status({ entries: [ENTRY] })).entries).toEqual([{ phrase: ENTRY.phrase, route: "unused", reason: "not-taken" }]);
});

/** The stop string the owner sets for every turn they host. */
const HOST_STOP = "<|end|>";

// A Chat row whose Responses route, listed first, takes a stop list and no word bias, and whose chat completions route
// takes word bias and no stop list. A turn that sends both keeps one knob on either route, so the routes tie on the first.
async function bindStopRow(caller: Caller): Promise<void> {
  const route = (api: "chat-completions" | "responses") => ({ wire: "openai-compat", api, path: null }) as const;
  const sampling = { temperature: { min: 0, max: 2 } };
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: { input: ["text"], context: { window: 32_000 }, sampling: { ...sampling, logitBias: true, stop: false } },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
      ],
      routes: [{ route: route("responses"), capability: { generation: { sampling: { ...sampling, logitBias: false, stop: true } } } }],
    },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

// The pane reads the turn the owner hosts, which joins their own stop strings onto the preset's. Red on a read that
// sends no stops: the entry's bias alone sends it to chat completions, while every turn the owner hosts carries the stop
// and goes out on Responses, which takes no bias.
test("an entry reads on the route the owner's own stops send their turn to", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  await bindStopRow(caller);
  // Control: with no stop set, the bias sends the turn to chat completions, which spells it for no token.
  expect((await caller.wordLists.status({ entries: [ENTRY] })).entries).toEqual([{ phrase: ENTRY.phrase, route: "unused", reason: "not-tokenized" }]);
  await caller.settings.updateUserSettingsSection({ section: "chat", patch: { customStoppingStrings: [HOST_STOP] } });
  expect((await caller.wordLists.status({ entries: [ENTRY] })).entries).toEqual([{ phrase: ENTRY.phrase, route: "unused", reason: "not-taken" }]);
});
