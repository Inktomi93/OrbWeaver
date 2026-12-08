// @subject packages/inference/src/backends/google/options.ts
// A row's `cachedContent` extra names a Gemini cache that already holds the system instructions and tools. A reference
// that names no `cachedContents/` resource is refused, and so is a turn that would send its own system prompt or tools
// beside one, because Gemini would refuse the pair; both are refused before any request leaves. A bare turn sends the
// reference. Entry: the executor's chat turn, Google's host scripted.
import type { ChatToolDefinition } from "@orb/inference";
import { textPart } from "@orb/inference";
import type { JsonValue } from "@orb/kit/json";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const CACHE = "cachedContents/orb-ledger";
const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] }, finishReason: "STOP" }] };
const TOOL: ChatToolDefinition = {
  type: "function",
  name: "look_up",
  description: "Look a name up.",
  inputSchema: projectJsonSchema(z.object({ name: z.string() })),
  inputShape: { name: z.string() },
};

interface Asked {
  readonly reference: JsonValue;
  readonly system?: string;
  readonly dynamic?: string;
  /** A system row in the history, as a cue lands. */
  readonly systemRow?: string;
  readonly tools?: readonly ChatToolDefinition[];
  readonly toolChoice?: "none";
}

function chatHost(bodies: Record<string, unknown>[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    bodies.push(z.record(z.string(), z.unknown()).parse(await request.json()));
    return new Response(`data: ${JSON.stringify(TEXT_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
}

async function turnWith(root: ServerTestHarness, asked: Asked): Promise<Awaited<ReturnType<typeof settledProviderError>>> {
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.8-flash",
    capability: generationCapability(),
    extras: { cachedContent: asked.reference },
  });
  return await settledProviderError(() =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: asked.system ?? "", dynamic: asked.dynamic ?? "" },
      history: [
        { role: "user", content: [textPart("Who keeps the ledger?")] },
        ...(asked.systemRow === undefined ? [] : [{ role: "system" as const, content: asked.systemRow }]),
      ],
      ...(asked.tools === undefined ? {} : { tools: asked.tools }),
      ...(asked.toolChoice === undefined ? {} : { toolChoice: { type: asked.toolChoice } }),
    }),
  );
}

test("a bare turn sends the cache reference, which the SDK places at the top of the body", async () => {
  const bodies: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: chatHost(bodies) });
  const { error } = await turnWith(root, { reference: CACHE });
  expect(error).toBeNull();
  // A system prompt of blanks states nothing, so it does not collide with the cache.
  const blank = await turnWith(root, { reference: CACHE, system: "  ", dynamic: " " });
  expect(blank.error).toBeNull();
  expect(bodies.map((body) => body["cachedContent"])).toEqual([CACHE, CACHE]);
});

test.for([
  { label: "a reference that names no cachedContents resource", asked: { reference: "orb-ledger" }, words: "must name an existing cachedContents resource" },
  { label: "a reference with a path past the resource", asked: { reference: `${CACHE}/extra` }, words: "must name an existing cachedContents resource" },
  { label: "a reference under another resource", asked: { reference: `projects/p/${CACHE}` }, words: "must name an existing cachedContents resource" },
  { label: "a reference that is not a string", asked: { reference: 7 }, words: "must name an existing cachedContents resource" },
  {
    label: "a system prompt beside the cache",
    asked: { reference: CACHE, system: "You keep the ledger." },
    words: "owns immutable system instructions and tools",
  },
  {
    label: "a per-turn system half beside the cache",
    asked: { reference: CACHE, dynamic: "It is dusk." },
    words: "owns immutable system instructions and tools",
  },
  {
    label: "a system row in the history beside the cache",
    asked: { reference: CACHE, systemRow: "A cue." },
    words: "owns immutable system instructions and tools",
  },
  { label: "a tool choice beside the cache", asked: { reference: CACHE, toolChoice: "none" as const }, words: "owns immutable system instructions and tools" },
  { label: "a tool beside the cache", asked: { reference: CACHE, tools: [TOOL] }, words: "owns immutable system instructions and tools" },
])("$label is refused before any request leaves", async ({ asked, words }) => {
  const bodies: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({ providerFetch: chatHost(bodies) });
  const { error } = await turnWith(root, asked);
  expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining(words) });
  expect(bodies).toEqual([]);
});
