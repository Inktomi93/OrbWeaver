// A server's fixed notice sent as a 200 reply ends a /responses turn as a refusal, exactly as it ends a chat-completions
// turn: the row's stated spelling, a reply that opens with the notice and reports no tokens. A reply that reports tokens
// is the model's own words and stays one.
// @subject packages/inference/src/backends/openai-compat/responses.ts
// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
import type { ErrorSpelling } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

// Typed against the production union, so a renamed spelling fails `tsc` here.
const MEMORY_NOTICE_SPELLING: ErrorSpelling = "literouter-memory-notice";

// The two opening lines the memory-notice spelling matches (docs/law/literouter-api-surface.md).
const NOTICE =
  "**Chat memory setup required for this model**\n\n[LiteRouter] Please log in to your LiteRouter dashboard, open Model settings > Context trimming, set System prompt and Chat history above 1, then try again.";

function frame(type: string, payload: Record<string, unknown>): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
}

/** A Responses stream answering `text`, its terminal frame carrying `usage` only when one is given. */
function repliesWith(text: string, usage?: { readonly in: number; readonly out: number }): typeof fetch {
  const response = { id: "resp-1", ["created_at"]: 1, model: "m" };
  const body = [
    frame("response.created", { response }),
    frame("response.output_item.added", { ["output_index"]: 0, item: { type: "message", id: "msg-1" } }),
    frame("response.output_text.delta", { ["item_id"]: "msg-1", ["output_index"]: 0, delta: text }),
    frame("response.output_text.done", { ["item_id"]: "msg-1", ["output_index"]: 0, text }),
    frame("response.output_item.done", { ["output_index"]: 0, item: { type: "message", id: "msg-1" } }),
    frame("response.completed", {
      response: { ...response, ...(usage === undefined ? {} : { usage: { ["input_tokens"]: usage.in, ["output_tokens"]: usage.out } }) },
    }),
  ].join("");
  return (input, init) =>
    Promise.resolve(
      new Request(input, init).url.endsWith("/responses")
        ? new Response(body, { headers: { "content-type": "text/event-stream" } })
        : Response.json({ data: [] }),
    );
}

async function turnOrRefusal(fetchImpl: typeof fetch): Promise<ChatResult | ProviderError> {
  await using root = await createRuntimeRoot({ providerFetch: fetchImpl });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: LITEROUTER_PROVIDER_ID,
    model: "gpt-4o-mini:metered",
    api: "responses",
    capability: generationCapability(),
  });
  try {
    return await root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw new Error("the turn rejected with a non-provider failure", { cause: error });
  }
}

test("the setup notice a LiteRouter row sends as a /responses reply with no usage is a refusal naming the spelling", async () => {
  const outcome = await turnOrRefusal(repliesWith(NOTICE));
  expect(outcome).toBeInstanceOf(ProviderError);
  expect(outcome).toMatchObject({ kind: "invalid", retryable: false, detail: MEMORY_NOTICE_SPELLING });
});

test("the same words with usage reported, or a reply that only mentions the notice, stay the model's reply", async () => {
  const withUsage = await turnOrRefusal(repliesWith(NOTICE, { in: 37, out: 9 }));
  expect(withUsage).not.toBeInstanceOf(ProviderError);
  expect(withUsage).toMatchObject({ reply: NOTICE });
  const mention = await turnOrRefusal(repliesWith(`Your ${NOTICE} banner is gone.`));
  expect(mention).toMatchObject({ reply: `Your ${NOTICE} banner is gone.` });
});
