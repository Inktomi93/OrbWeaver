// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/plan/cache.ts
// A route whose model takes no prompt-cache markers stays silent about them until the user chooses a cache setting for
// the connection: the shipped default is on, but on such a route it places nothing and says nothing. A stored setting is
// the user's choice, so it still warns. Both run through a chat turn on a root whose provider edge is scripted.
import type { PromptCacheSettings } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, SHIPPED_PROMPT_CACHE, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { APP_MARKERS_UNSUPPORTED_WARNING } from "#inference/plan/cache.ts";
import { createRuntimeRoot, wireConnection } from "./runtime.fixtures.ts";

/** A custom server that states a context window and nothing about prompt caching: no markers, no implicit cache. */
const NO_MARKERS = { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } } as const;

async function eventsOf(promptCache: PromptCacheSettings | undefined): Promise<readonly ChatEvent[]> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "no-markers-model",
    api: "chat-completions",
    declared: NO_MARKERS,
    ...(promptCache === undefined ? {} : { promptCache }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  expect(recorded).toHaveLength(1);
  return turn.events;
}

const markerWarnings = (events: readonly ChatEvent[]): readonly ChatEvent[] =>
  events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.cacheControlAdjusted && event.message === APP_MARKERS_UNSUPPORTED_WARNING);

test("a connection that stored no cache setting raises no marker warning on a route that takes no markers", async () => {
  expect(markerWarnings(await eventsOf(undefined))).toEqual([]);
});

test("a connection that stored a cache setting still warns that its markers are unsupported", async () => {
  expect(markerWarnings(await eventsOf(SHIPPED_PROMPT_CACHE))).toHaveLength(1);
});
