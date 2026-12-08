// @subject packages/inference/src/backends/openai-compat/model.ts
// @subject packages/inference/src/backends/http/response-cache.ts
// The plan's replay header set is the one a turn sends on every OpenRouter route that takes it. A lifetime header the
// connection configures that is not a number of seconds is dropped with the plan's one warning on chat completions and on
// Responses, as it is on Messages; one written as digits goes out as the plan's clamped value; a row that configures no
// lifetime sends none and warns of none. Each case runs `runChatTurn` on the shipped OpenRouter row and reads the headers
// the server received.

import type { ChatApi } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { unusableReplayTtlWarning } from "#inference/plan/cache.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const TTL_HEADER = "x-openrouter-cache-ttl";
const ENABLED_HEADER = "x-openrouter-cache";
const APIS = ["chat-completions", "responses"] as const satisfies readonly ChatApi[];

interface Turned {
  readonly sent: RecordedRequest;
  readonly messages: readonly string[];
}

/** One turn on the OpenRouter row with the connection's own `headers`; resolves to what the server received and what the turn warned. */
async function turnWith(api: (typeof APIS)[number], headers: Record<string, string>): Promise<Turned> {
  const recorded: RecordedRequest[] = [];
  if (api === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Noted." }));
    return await turnOn(api, headers, server.execute, recorded);
  }
  using server = openAiServer(recorded, () => ({}));
  return await turnOn(api, headers, server.execute, recorded);
}

async function turnOn(api: (typeof APIS)[number], headers: Record<string, string>, providerFetch: typeof fetch, recorded: RecordedRequest[]): Promise<Turned> {
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    model: "openai/gpt-6-luna",
    api,
    capability: generationCapability(),
    transport: { headers },
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return {
    sent,
    messages: turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.cacheControlAdjusted ? [event.message] : [])),
  };
}

test.for(APIS)("a configured replay lifetime that is not a number is dropped with one warning on %s, and the rest of the replay headers stay", async (api) => {
  const dropped = await turnWith(api, { [ENABLED_HEADER]: "true", [TTL_HEADER]: "soon" });
  expect(dropped.sent.headers[ENABLED_HEADER]).toBe("true");
  expect(dropped.sent.headers[TTL_HEADER]).toBeUndefined();
  const baseline = await turnWith(api, {});
  expect(dropped.messages).toEqual([...baseline.messages, unusableReplayTtlWarning("soon")]);
});

test.for(APIS)(
  "a configured replay lifetime written as digits goes out clamped on %s, and a row that configures none sends none and warns of none",
  async (api) => {
    const typed = await turnWith(api, { [ENABLED_HEADER]: "true", [TTL_HEADER]: "999999999" });
    expect(typed.sent.headers[TTL_HEADER]).toBe("86400");
    // The route's own notices are the same with no replay headers at all; the lifetime adds none.
    const baseline = await turnWith(api, {});
    expect(typed.messages).toEqual(baseline.messages);

    const none = await turnWith(api, { [ENABLED_HEADER]: "true" });
    expect(none.sent.headers[TTL_HEADER]).toBeUndefined();
    expect(none.messages).toEqual(baseline.messages);
  },
);
