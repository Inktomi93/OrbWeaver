// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// The fit names the mechanism behind its numbers, read off the route's counter: measured where the route's tokenize
// endpoint answered, the estimate where the route has none, and the estimate again when the endpoint failed and the fit
// fell back to it. The counters come from the composed runtime over stored connections; only the server's HTTP edge
// is scripted.
import type { ChatReasoningPart, ProviderExecutedItem } from "@orb/contracts/chat";
import type { PassageCounter } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, REASONING_REPLAY_FLOOR, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_NAMES_BEHAVIOR } from "@orb/contracts/preset";
import type { MessageId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { buildHistoryBudget } from "#server/domain/chat/assembly/history-budget.ts";
import { shapeTurn } from "#server/domain/chat/substrate/assembly-access.ts";
import { buildWireHistory, convertsToEmptyWireRow, shapeConvertFit } from "#server/domain/chat/substrate/wire-history.ts";

const BOX = "http://127.0.0.1:8000/v1";
const MODEL = "acme/local-27b";
const WINDOW = 8192;
const MEASURED = "endpoint" satisfies TokenCountMechanism;
const ESTIMATED = "quad-chars" satisfies TokenCountMechanism;
const NO_IMAGES = (): Promise<never> => Promise.reject(new Error("no image in this history"));

/** A model list on every read; the tokenize route answers one id per word, or 500 when `tokenizes` is false. */
function box(tokenizes: boolean): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] });
    }
    if (!tokenizes) {
      return new Response("tokenizer offline", { status: 500 });
    }
    const body: unknown = await request.json();
    const prompt = typeof body === "object" && body !== null && "prompt" in body && typeof body.prompt === "string" ? body.prompt : "";
    return Response.json({ tokens: prompt.split(" ").map((_word, at) => at) });
  };
}

async function counterFor(
  root: ServerTestHarness,
  providerId: typeof VLLM_PROVIDER_ID | typeof CUSTOM_OPENAI_PROVIDER_ID,
): Promise<PassageCounter<AbortSignal>> {
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId,
    credentialId: null,
    baseUrl: BOX,
    model: MODEL,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: WINDOW } }, server: { detectServer: false } },
  });
  const { resolved } = await root.app.runtime.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id });
  return root.app.runtime.catalogs.passageCounter(resolved, "turn");
}

async function fitWith(counter: PassageCounter<AbortSignal>): ReturnType<typeof shapeConvertFit> {
  return await shapeConvertFit({
    passage: { counter, system: ["You are a narrator."], signal: new AbortController().signal },
    canon: [],
    shape: (canon) =>
      shapeTurn({
        canon,
        appendUserTurn: "the lantern goes out",
        injections: undefined,
        output: "per-speaker",
        cardScope: "merged",
        scopedTargetId: null,
        namesBehavior: DEFAULT_NAMES_BEHAVIOR,
        speakers: { user: "Nate", assistant: "Narrator" },
        groupNudge: null,
        convertsToEmptyWireRow,
      }),
    convert: (history) =>
      buildWireHistory(
        {
          attachmentVerdict: () => "withheld",
          attachmentRoomTokens: Number.POSITIVE_INFINITY,
          resolveImageUrl: NO_IMAGES,
          cardKeepLastX: undefined,
          canon: [],
          reasoningReplay: REASONING_REPLAY_FLOOR,
          reasoningByMessage: new Map<MessageId, readonly ChatReasoningPart[]>(),
          providerItemsByMessage: new Map<MessageId, readonly ProviderExecutedItem[]>(),
          loadInlineReplyAssetIds: NO_IMAGES,
        },
        history,
      ),
    budget: buildHistoryBudget({
      windowTokens: WINDOW,
      maxInputTokens: undefined,
      maxContextTokens: undefined,
      maxOutputTokens: 256,
      systemTokens: 0,
      outputCeiling: undefined,
    }),
  });
}

test("a route whose tokenize endpoint answers fits on measured numbers and says so", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: box(true), secretBoxKey: SECRET_BOX_TEST_KEY });
  const fit = await fitWith(await counterFor(root, VLLM_PROVIDER_ID));
  expect({ mechanism: fit.countMechanism, notice: fit.notice }).toEqual({ mechanism: MEASURED, notice: null });
});

test("a route with no tokenize endpoint fits on the estimate and says so", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: box(true), secretBoxKey: SECRET_BOX_TEST_KEY });
  const fit = await fitWith(await counterFor(root, CUSTOM_OPENAI_PROVIDER_ID));
  expect({ mechanism: fit.countMechanism, notice: fit.notice }).toEqual({ mechanism: ESTIMATED, notice: null });
});

test("a tokenize endpoint that fails leaves the fit on the estimate, and the fit names the estimate, not the endpoint", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: box(false), secretBoxKey: SECRET_BOX_TEST_KEY });
  const counter = await counterFor(root, VLLM_PROVIDER_ID);
  // The route plans to measure; the fit's numbers still came from the estimate.
  expect(counter.mechanism).toBe(MEASURED);
  const fit = await fitWith(counter);
  expect({ mechanism: fit.countMechanism, notice: fit.notice }).toEqual({ mechanism: ESTIMATED, notice: "context_tokenizer_unavailable" });
});
