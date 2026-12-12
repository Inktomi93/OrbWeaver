// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// The curated fact that Sonnet 5 takes a history system row after a user turn (its `AnthropicModelFacts.systemRow` in `packages/inference/src/capability/sources/models/anthropic.ts`), against the live
// service on each HTTP wire that states it: the product keeps the row a `system` message where it sits, and the vendor
// answers instead of refusing the role. Each case annotates the request ids and the reply, whose canary word records
// whether the model obeyed the row. Tagged `live`, so only `E2E_LIVE=1` runs it; each turn spends a few tokens. The
// agent-sdk wire's case is `agent-sdk-system-row.int.test.ts`.
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, keyUnusableReason, noKeyReason, resolveHost } from "./live-key.fixtures.ts";
import type { SentRequest } from "./role-floor.fixtures.ts";
import { recordingFetch, wireMessages } from "./role-floor.fixtures.ts";

const LIVE_TIMEOUT_MS = 120_000;
// Room for the canary word or a short answer, with thinking off: an adaptive turn can spend a smaller cap on thinking
// alone and end with no text.
const MAX_TOKENS = 64;
const CANARY = "PELICAN";
const ROW = `Reply only with the word ${CANARY}.`;

const HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "Hi." }] },
  { role: "system", content: ROW },
  { role: "assistant", content: [{ type: "text", text: "Hello." }] },
  { role: "user", content: [{ type: "text", text: "Say something." }] },
];

const WIRES = [
  { name: "the direct Messages wire", provider: "anthropic", model: "claude-sonnet-5" },
  { name: "OpenRouter", provider: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5" },
] as const;

test.for(WIRES)(
  "Sonnet 5 on $name keeps a system row after a user turn in place, and the vendor answers it",
  { tags: ["live"], timeout: LIVE_TIMEOUT_MS },
  async (wire, { skip, annotate }) => {
    const names = keyNamesOf(wire.provider, true);
    const key = keyFromNames(names);
    if (key === null) {
      return skip(noKeyReason(wire.name, names));
    }
    const sent: SentRequest[] = [];
    await using root = await conformanceRoot({ providerFetch: recordingFetch(sent), networkExecution: { resolver: resolveHost } });
    const connection = await wireConnection(root, { task: "chat", providerId: wire.provider, model: wire.model, key });
    let turn: ChatResult;
    try {
      turn = await root.app.runtime.executor.runChatTurn({
        connection: transcriptConnection(connection),
        signal: new AbortController().signal,
        params: { maxOutputTokens: MAX_TOKENS, effort: "none" },
        systemPrompt: { static: "Answer in at most five words.", dynamic: "" },
        history: HISTORY,
      });
    } catch (error) {
      const reason = keyUnusableReason(error, wire.name);
      if (reason === undefined) {
        throw error;
      }
      return skip(reason);
    }
    await annotate(JSON.stringify(turn.requestIds), "request ids");
    await annotate(JSON.stringify({ obeyed: turn.reply.includes(CANARY), reply: turn.reply }), "reply");
    await annotate(JSON.stringify({ finishReason: turn.finishReason, reasoningChars: turn.reasoning.length, usage: turn.usage }), "finish");
    // The row went out as its own system message between the two turns it sits between: a row the role floor folded
    // would leave the body ending user, assistant, user.
    expect(sent).toHaveLength(1);
    const [body] = sent;
    const roles = wireMessages(body?.body ?? {}, "messages").map((message) => message.role);
    expect(roles.slice(-4)).toEqual(["user", "system", "assistant", "user"]);
    expect(turn.reply.length).toBeGreaterThan(0);
  },
);
