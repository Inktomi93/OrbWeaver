// @subject packages/inference/src/backends/openai-compat/chat.ts
// A chat-completions turn sends the preset's verbosity as the body's `verbosity` field on all three routes that build a
// chat body (the vendor's own route, the permissive compatible route and the router's), but only for a model whose
// capability lists that level; a level it does not list is dropped from the body with a warning on the turn.
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatEvent, ChatHistoryMessage } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

/** Each route that builds a chat-completions body, with a model its row can serve. A GPT id states Responses as its vendor api and
 *  the selector sends it there, so the vendor's and the router's rows use an id that states none (a chat-only audio id, an
 *  open-weight one) and the turn stays on chat completions, the subject here. */
const ROUTES = [
  { why: "the vendor's own route", providerId: OPENAI_PROVIDER_ID, model: "gpt-4o-audio-preview" },
  { why: "the permissive compatible route", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "local-model" },
  { why: "the router's route", providerId: OPENROUTER_PROVIDER_ID, model: "openai/gpt-oss-120b" },
] as const;

async function verbosityTurn(
  route: (typeof ROUTES)[number],
  levels: ("low" | "medium" | "high")[],
  params: UserIntent,
): Promise<{ readonly body: RecordedRequest["body"]; readonly events: readonly ChatEvent[] }> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: route.providerId,
    model: route.model,
    capability: generationCapability({ verbosity: levels }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the chat turn reached no endpoint");
  }
  return { body: first.body, events: turn.events };
}

const warningCodes = (events: readonly ChatEvent[]): string[] => events.flatMap((event) => (event.kind === "warning" ? [event.code] : []));

for (const route of ROUTES) {
  test(`on ${route.why} a verbosity the model lists rides the body, and one it does not is dropped with a warning`, async () => {
    const listed = await verbosityTurn(route, ["low", "high"], { verbosity: "low" });
    expect(listed.body["verbosity"]).toBe("low");
    expect(warningCodes(listed.events)).not.toContain(WARNING_CODE.verbosityDropped);

    const unlisted = await verbosityTurn(route, ["low", "high"], { verbosity: "medium" });
    expect(unlisted.body["verbosity"]).toBeUndefined();
    expect(warningCodes(unlisted.events)).toContain(WARNING_CODE.verbosityDropped);

    const none = await verbosityTurn(route, [], { verbosity: "low" });
    expect(none.body["verbosity"]).toBeUndefined();
    expect(warningCodes(none.events)).toContain(WARNING_CODE.verbosityDropped);
  });
}
