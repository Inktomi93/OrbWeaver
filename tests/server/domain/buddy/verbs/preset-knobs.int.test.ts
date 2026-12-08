// @subject packages/server/src/domain/buddy/substrate/preset-intent.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/chat.ts
// ONE connection, ONE preset, two turns: a build step and a chat turn. The two vendor bodies must carry the same
// sampling, stop set and output cap, because both fold the familiar's preset through the calls chat's turn pipeline
// makes. Red: a loop that samples from a constant of its own, whose body carries the shared 2048 output and no
// temperature, passing as "the preset is the only home".
//
// The connection is a declared `custom-openai` server whose capability STATES temperature, top_p and stop: the direct
// Anthropic wire fail-closes sampling on every current Claude, so a body there could not prove a sampler at all.

import { createCharacterSchema } from "@orb/contracts/character";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

// Distinctive enough that no default or capability rung produces them, and inside the declared spans below, so the
// gate states every one instead of dropping it.
const KNOBS = {
  temperature: 0.42,
  topP: 0.33,
  maxOutputTokens: 1300,
  stop: ["\n\nASSISTANT:"],
};

// The four fields the preset owns and the server sends verbatim, read off the wire's own snake_case names. Every one is
// REQUIRED, so a body missing one fails here rather than passing a comparison that skipped it.
const bodySchema = z.looseObject({
  ["max_tokens"]: z.number(),
  temperature: z.number(),
  ["top_p"]: z.number(),
  stop: z.array(z.string()),
});

interface Sampling {
  readonly maxTokens: number;
  readonly temperature: number;
  readonly topP: number;
  readonly stop: readonly string[];
}

function samplingOf(request: RecordedRequest): Sampling {
  const { ["max_tokens"]: maxTokens, temperature, ["top_p"]: topP, stop } = bodySchema.parse(request.body);
  return { maxTokens, temperature, topP, stop };
}

/** A real room and its real graph; the vendor answers the chat-completions route and the corpus keeps everything else. */
async function roomOn(vendor: { readonly execute: typeof fetch }): Promise<ChatRoot> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused preset-knobs corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    characters: [createCharacterSchema.parse({ handle: "aria", name: "aria", description: "A patient archivist." })],
    transcript: [
      { role: "user", content: "First question." },
      { role: "assistant", speakerHandle: "aria", content: "First answer." },
    ],
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      return request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")
        ? await vendor.execute(request)
        : await corpus.execute(request);
    },
  });
}

test("a preset samples a build step and a chat turn alike on one connection", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  const recorded: RecordedRequest[] = [];
  const replies = ["Second answer.", "Done."];
  using vendor = openAiServer(recorded, () => ({ content: replies.shift() ?? "ok" }), 2);
  await using h = await roomOn(vendor);
  const caller = await h.root.internalCallerFor(h.owner.userId);

  // ONE preset, the familiar's and the chat's: the user's default preset (which a chat turn resolves) is the same row
  // `buddy.preset` names.
  const preset = await h.root.services.preset.create({
    userId: h.owner.userId,
    name: "Cold archive",
    kind: "chat",
    config: { ...DEFAULT_PROMPT_CONFIG, params: KNOBS },
  });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });

  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    // The declared capability STATES the samplers and an output span wide enough for the preset's cap.
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, stop: true },
        output: { maxTokens: { min: 1, max: 32_000 } },
        tools: { parallel: false },
      },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const { id: sessionId } = await caller.buddy.startSession({ name: "preset knobs" });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  // The familiar's own preset write door: the same choice vocabulary the editor uses, stored on the buddy section.
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: { kind: "preset", presetId: preset.id } } });

  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Second question." });
  const build = await runBuild(h.root, h.owner, { sessionId, text: "Say done." });
  expect(builtResult(build)).toMatchObject({ end: "replied", reply: "Done." });
  expect(recorded).toHaveLength(2);
  const [chatBody, buildBody] = recorded.map(samplingOf);

  // The preset is real: the chat body carries its values, not a provider default.
  expect(chatBody).toStrictEqual({
    maxTokens: KNOBS.maxOutputTokens,
    temperature: KNOBS.temperature,
    topP: KNOBS.topP,
    stop: [...KNOBS.stop],
  });
  // The claim: equal preset values, equal knobs — the build step's body is the chat turn's body on every sampler field.
  expect(buildBody).toStrictEqual(chatBody);
});
