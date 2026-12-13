// @subject packages/inference/src/capability/sources/curated/openai.ts
// OpenAI's model list names realtime, live, transcription, speech and moderation ids beside its chat models. None serves
// a turn this app sends on a chat route, so the list leaves each off and names why on the warn line, and a chat model
// and an audio chat model stay. A `-pro` id lists, and resolves to the row's Responses route, the one it answers on.
// Model ids: the realtime, live, audio and -pro ids are the vendor list's own non-chat entries; a chat id stands for a model that stays listed.
import type { CatalogUnlisted, RouteKey } from "@orb/contracts/inference";
import { modelIdSchema, OPENAI_PROVIDER_ID, providerIdSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { curatedUnlisted } from "#inference/capability/sources/curated/loader.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../roles/runtime.fixtures.ts";
import { unlistedEntriesOf, unlistedReasonsOf } from "./unlisted-line.fixtures.ts";

const OPENAI_PROVIDER = OPENAI_PROVIDER_ID;
const OPENAI_LIST_LABEL = `${OPENAI_PROVIDER} models`;
const LOG_SCAN_LIMIT = 200;
const logEntrySchema = z.object({ msg: z.string() });

/** One id of each family the live list names (`docs/law/openai-api-surface.md`, Models), and why no list carries it, or
 *  `null` for a model a chat route serves. */
const LISTED_IDS: readonly (readonly [string, CatalogUnlisted["reason"] | null])[] = [
  ["gpt-6-luna", null],
  ["gpt-5.5-pro", null],
  ["gpt-audio-1.5", null],
  ["gpt-realtime-2", "api-not-on-wire"],
  ["gpt-live-1", "api-not-on-wire"],
  ["gpt-transcribe", "api-not-on-wire"],
  ["gpt-4o-mini-transcribe", "api-not-on-wire"],
  ["whisper-1", "api-not-on-wire"],
  ["tts-1-hd-1106", "api-not-on-wire"],
  ["gpt-4o-mini-tts", "api-not-on-wire"],
  ["omni-moderation-latest", "api-not-on-wire"],
];

/** A `GET /models` answer as the vendor sends it: `id`, `object`, `created`, `owned_by` and `shutdown_date` per row. */
const PAGE = {
  object: "list",
  data: LISTED_IDS.map(([id]) => ({ id, object: "model", created: 1, ["owned_by"]: "system", ["shutdown_date"]: null })),
};

function loggedMessages(root: Awaited<ReturnType<typeof createRuntimeRoot>>): string[] {
  return root.observability.logLines(LOG_SCAN_LIMIT).flatMap((line) => {
    const entry = logEntrySchema.safeParse(JSON.parse(line));
    return entry.success ? [entry.data.msg] : [];
  });
}

test("an OpenAI family no chat route serves is left off the list and named, and the chat models stay", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(PAGE)), logLevel: "warn" });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: OPENAI_PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });

  expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual(["gpt-6-luna", "gpt-5.5-pro", "gpt-audio-1.5"]);
  const unlisted = LISTED_IDS.flatMap(([id, reason]) => (reason === null ? [] : [`${id}: ${reason}`]));
  const entries = unlistedEntriesOf(loggedMessages(root), OPENAI_LIST_LABEL, PAGE.data.length, unlisted.length);
  expect(unlistedReasonsOf(entries)).toEqual({ reasons: unlisted, uncited: [] });
  // Each entry carries its curated row's own cite: the realtime row's, in the vendor's words.
  const route: RouteKey = {
    provider: providerIdSchema.parse(OPENAI_PROVIDER),
    wire: WIRE.openaiCompat,
    api: "chat-completions",
    path: null,
    nativeChat: null,
    samplerEnvelope: null,
  };
  const realtimeCite = curatedUnlisted({ model: modelIdSchema.parse("gpt-realtime-2"), route })?.cite;
  expect(realtimeCite).toContain("realtime sessions are served over /realtime");
  expect(entries.find((entry) => entry.startsWith("gpt-realtime-2: "))).toBe(`gpt-realtime-2: api-not-on-wire (${realtimeCite})`);
});

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("a resolve must not reach the network")) };

test("a -pro id resolves to the Responses route, and a chat model beside it keeps Chat first", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const pro = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER, model: "gpt-5.5-pro" });
  const chat = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER, model: "gpt-6-luna" });

  expect({ api: pro.api, offered: (pro.routes ?? []).map((route) => route.api) }).toEqual({ api: "responses", offered: [] });
  // The control: a model both routes serve resolves on the row's first route and offers both.
  expect({ api: chat.api, offered: (chat.routes ?? []).map((route) => route.api) }).toEqual({
    api: "chat-completions",
    offered: ["chat-completions", "responses"],
  });
});
