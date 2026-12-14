// @subject packages/server/src/domain/automation/substrate/dispatch-lifetimes.ts
// A rule fire's provider call ends when its rule is deleted or disabled, or when its chat is deleted, not only at
// shutdown. Each case holds the fire's analysis call at the provider and ends one scope while it waits.
import { createBookSchema } from "@orb/contracts/world-info";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { ANALYSIS_PROTECT_TAIL } from "#server/domain/automation/contract/analysis.ts";

const BRIEF = "Record the ledger room's lore.";
// Two rows behind the protect tail: the analysis reads a settled span, and this is its smallest one.
const ROWS = ANALYSIS_PROTECT_TAIL + 2;
// Under the case budget, so an end that never reaches the held call fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

interface Scope {
  readonly label: string;
  readonly end: (h: ChatRoot, ruleId: Awaited<ReturnType<ChatRoot["root"]["services"]["automation"]["createRule"]>>["id"]) => Promise<void>;
}

const SCOPES: readonly Scope[] = [
  { label: "its rule is deleted", end: (h, ruleId) => h.root.services.automation.deleteRule({ principal: h.owner, ruleId }) },
  { label: "its rule is disabled", end: (h, ruleId) => h.root.services.automation.setRuleEnabled({ principal: h.owner, ruleId, enabled: false }) },
  { label: "its chat is deleted", end: (h) => h.root.services.chat.delete({ principal: h.owner, chatId: h.chatId }) },
];

test.for(SCOPES)("a rule's held analysis call ends when $label", async ({ end }) => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The night passes.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const held = Promise.withResolvers<Request>();
  // A held call the fire never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if ((await request.clone().text()).includes(BRIEF)) {
          held.resolve(request);
          await Promise.race([new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
          request.signal.throwIfAborted();
        }
        return await physical.execute(request);
      },
    }),
  );
  for (let index = 0; index < ROWS; index += 1) {
    await h.caller.chat.commitMessage({ chatId: h.chatId, timeZone: UTC_TIME_ZONE, content: `Beat ${String(index)} in the ledger room.` });
  }
  const book = await h.root.services.worldInfo.createBook({ principal: h.owner, input: createBookSchema.parse({ name: "Ledger lore" }) });
  await h.root.services.worldInfo.attachToChat({ principal: h.owner, chatId: h.chatId, bookId: book.id });
  const rule = await h.root.services.automation.createRule({
    principal: h.owner,
    chatId: h.chatId,
    name: "Ledger lore",
    trigger: { bus: "chat", type: "messageCommitted" },
    predicateCel: "false",
    timeZone: UTC_TIME_ZONE,
    actions: [{ type: "run_analysis", brief: BRIEF, routes: { lore: { apply: "direct", bookId: book.id } } }],
  });
  await h.root.services.automation.setRuleEnabled({ principal: h.owner, ruleId: rule.id, enabled: true });
  const fire = h.root.services.automation.runRuleNow({ principal: h.owner, ruleId: rule.id });
  const request = await held.promise;
  expect(request.signal.aborted).toBe(false);
  await end(h, rule.id);
  await expect.poll(() => request.signal.aborted, POLL).toBe(true);
  await fire.catch(() => undefined);
});
