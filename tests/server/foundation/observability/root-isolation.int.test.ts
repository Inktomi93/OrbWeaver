// @subject packages/server/src/foundation/observability/rings.ts
// @subject packages/server/src/foundation/observability/audit.ts
// @subject packages/server/src/domain/embeddings/substrate/avatar-analysis-availability.ts
// Two roots composed in one worker each read only their own log, request, trace and wire-capture rings, audit
// failures, instance id and embeddings latches, through the production debug routes, the live socket and the indexer.

import { WIRE_CAPTURES_ROUTE } from "@orb/contracts/debug";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { streamConnectInputSchema } from "@orb/contracts/stream";
import { auditLogs } from "@orb/db";
import { readSeedAvatar, SEED_MANIFEST } from "@orb/default-content";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
  withheldTable,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const DEBUG_TOKEN = "root-isolation-debug-token";
const DEBUG_HEADERS = { "x-debug-token": DEBUG_TOKEN };
const PROBE_PATH = "/healthz";

// The debug records stay opaque; each read names only the correlation key it filters on.
const records = z.array(z.record(z.string(), z.unknown()));
const debugReads = {
  logs: z.object({ logs: records }),
  requests: z.object({ requests: records }),
  traces: z.object({ traces: records }),
  stats: z.object({ auditFailures: z.object({ count: z.number() }) }),
  captures: z.object({ captures: records }),
  outcomes: z.object({ outcomes: records }),
};

async function debugRead<T>(root: ServerTestHarness, path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await root.http.request(path, { headers: DEBUG_HEADERS });
  expect(response.status, path).toBe(200);
  return schema.parse(await response.json());
}

/** What this root's own debug surface holds for `requestId`. */
async function heldFor(root: ServerTestHarness, requestId: string): Promise<{ logs: number; requests: number; traces: number }> {
  const [logs, requests, traces] = await Promise.all([
    debugRead(root, `/api/_debug/logs?requestId=${encodeURIComponent(requestId)}`, debugReads.logs),
    debugRead(root, "/api/_debug/requests", debugReads.requests),
    debugRead(root, "/api/_debug/traces", debugReads.traces),
  ]);
  return {
    logs: logs.logs.length,
    requests: requests.requests.filter((record) => record["id"] === requestId).length,
    traces: traces.traces.filter((trace) => trace["requestId"] === requestId).length,
  };
}

/** The instance id the root's live socket announces first. */
async function announcedInstance(root: ServerTestHarness): Promise<string> {
  const caller = await root.internalCallerFor(root.ownerId);
  const { socketId } = streamConnectInputSchema.parse({ socketId: root.ids.uuid() });
  const frames = (await caller.stream.connect({ socketId }))[Symbol.asyncIterator]();
  try {
    const first = await frames.next();
    // A control frame rides the tracked envelope as its data slot.
    const frame: unknown = Array.isArray(first.value) ? first.value[1] : first.value;
    if (!isPlainObject(frame) || frame["type"] !== "serverReady" || typeof frame["serverInstanceId"] !== "string") {
      throw new Error("the live socket did not open with its serverReady frame");
    }
    return frame["serverInstanceId"];
  } finally {
    await frames.return?.();
  }
}

test("two roots in one worker keep their own log, request and trace rings, audit failures and instance id", async ({ ids }) => {
  await using first = await createServerHarness({ logLevel: "info", debugToken: DEBUG_TOKEN });
  // A second seeded sequence: two roots on one seed would mint the same instance id by construction.
  await using second = await createServerHarness({ logLevel: "info", debugToken: DEBUG_TOKEN, ids: createSeededIds(FIXTURE_ID_CURSOR) });
  const firstRequest = `root-isolation:first:${ids.uuid()}`;
  const secondRequest = `root-isolation:second:${ids.uuid()}`;

  expect((await first.http.request(PROBE_PATH, { headers: { "x-request-id": firstRequest } })).status).toBe(200);
  expect((await second.http.request(PROBE_PATH, { headers: { "x-request-id": secondRequest } })).status).toBe(200);

  expect(await heldFor(first, firstRequest)).toEqual({ logs: 1, requests: 1, traces: 1 });
  expect(await heldFor(first, secondRequest)).toEqual({ logs: 0, requests: 0, traces: 0 });
  expect(await heldFor(second, secondRequest)).toEqual({ logs: 1, requests: 1, traces: 1 });
  expect(await heldFor(second, firstRequest)).toEqual({ logs: 0, requests: 0, traces: 0 });

  {
    await using _withheld = await withheldTable(first.db, auditLogs);
    // An audited production write; the settings row lands, and only its audit row is refused.
    await first.services.settings.updateAppSettings({ principal: await first.principalFor(first.ownerId), partial: { corpusAutoindex: false } });
  }
  expect((await debugRead(first, "/api/_debug/db/stats", debugReads.stats)).auditFailures.count).toBe(1);
  expect((await debugRead(second, "/api/_debug/db/stats", debugReads.stats)).auditFailures.count).toBe(0);

  expect(await announcedInstance(first)).not.toBe(await announcedInstance(second));
});

/** How many provider request captures and turn outcomes this root's own debug surface holds for `chatId`. */
async function wireHeldFor(root: ServerTestHarness, chatId: ChatId): Promise<{ captures: number; outcomes: number }> {
  const [captures, outcomes] = await Promise.all([
    debugRead(root, `${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`, debugReads.captures),
    debugRead(root, `/api/_debug/wire/outcomes?chatId=${chatId}`, debugReads.outcomes),
  ]);
  return { captures: captures.captures.length, outcomes: outcomes.outcomes.length };
}

test("a turn's wire capture and outcome land only in the ring of the root that ran it", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A captured reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: { wireCapture: true, debugToken: DEBUG_TOKEN },
    providerFetch: (input, init) => corpus.execute(new Request(input, init)),
  });
  await using other = await createServerHarness({ wireCapture: true, debugToken: DEBUG_TOKEN, ids: createSeededIds(FIXTURE_ID_CURSOR) });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 } }, server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).aborted).toBe(false);
  await h.root.settleBackground();

  expect(await wireHeldFor(h.root, h.chatId)).toEqual({ captures: 1, outcomes: 1 });
  expect(await wireHeldFor(other, h.chatId)).toEqual({ captures: 0, outcomes: 0 });
});

/** A provider whose summarize model answers every chat request with a 404, the backend's "no such model" verdict;
 *  `analysisCalls` counts the requests it refused. */
function refusingAnalysisProvider(): { readonly execute: typeof fetch; readonly analysisCalls: () => number } {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No analysis is served.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  let refused = 0;
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      refused += 1;
      return Response.json({ error: { message: `The model \`${CORPUS_TEXT_MODEL}\` does not exist`, type: "invalid_request_error" } }, { status: 404 });
    }
    return await corpus.execute(request);
  };
  return { execute, analysisCalls: () => refused };
}

/** Index the bundled avatar on `root` and return how many analysis requests its provider refused. */
async function analyzeAvatarOn(root: ServerTestHarness, provider: ReturnType<typeof refusingAnalysisProvider>): Promise<number> {
  const principal = await root.principalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  const seeded = SEED_MANIFEST.find((item) => item.kind === "character");
  const avatar = seeded?.kind === "character" ? await readSeedAvatar(seeded.handle) : null;
  if (avatar === null) {
    throw new Error("the shipped seed pack has no character avatar");
  }
  const stored = await root.app.assets.store({ automationDepth: 0, principal, ...avatar, kind: "avatar" });
  await root.settleBackground();
  await root.app.embeddings.indexAsset(stored.assetId, { signal: new AbortController().signal, force: true });
  return provider.analysisCalls();
}

test("one root's unservable summarize model does not skip another root's analysis call", async () => {
  const firstProvider = refusingAnalysisProvider();
  await using first = await createServerHarness({ providerFetch: firstProvider.execute });
  expect(await analyzeAvatarOn(first, firstProvider)).toBeGreaterThan(0);

  const secondProvider = refusingAnalysisProvider();
  await using second = await createServerHarness({ providerFetch: secondProvider.execute, ids: createSeededIds(FIXTURE_ID_CURSOR) });
  expect(await analyzeAvatarOn(second, secondProvider)).toBeGreaterThan(0);
});
