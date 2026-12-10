// @subject packages/client/src/features/chat/components/variant-wire-viewer.tsx
// What this reply sent shows the reply's stored token scores for the host: each token with its chance and the alternatives it
// weighed. A reply that stored none shows no scores section. The turn runs on the composed server; only the stored scores are
// stated, because the wire read already returns what a scoring route stored (`variant-logprobs.int.test.ts`).

import { logprobLine } from "@orb/client/lib";
import { createCharacterSchema } from "@orb/contracts/character";
import type { TokenLogprob } from "@orb/contracts/chat";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { Locator, PlaywrightTestArgs } from "@playwright/test";
import { WIRE_TOKEN_SCORES_NAME, WIRE_VIEWER_TITLE, wireTokenScoresHeading } from "#client/features/chat/lib/chat-surface-names.ts";
import type { VariantWireViewerStory } from "./_chat-reads-boundary-stories.tsx";

const STORIES = "tests/client/features/chat/components/_chat-reads-boundary-stories";
const SHELL_READS = ["sessions.me", "settings.getUserSettings", "connection.list", "connection.listBindings"] as const;
const SCORED: readonly TokenLogprob[] = [
  { token: "Hel", logprob: Math.log(0.9), top: [{ token: "Hi", logprob: Math.log(0.08) }] },
  { token: "lo", logprob: Math.log(0.5), top: [] },
];

/** Mount the viewer over a real reply whose stored scores are `logprobs`, and run `check` while the server is still up. */
async function withViewer(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  logprobs: readonly TokenLogprob[] | null,
  check: (dialog: Locator) => Promise<void>,
): Promise<void> {
  await using construction = new AsyncDisposableStack();
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "A bold knight." })],
      providerFetch: (input, init) => physical.execute(new Request(input, init)),
    }),
  );
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hello" });
  const assistant = sent.messages.find((message) => message.role === "assistant");
  if (assistant === undefined) {
    throw new Error("the turn produced no assistant message");
  }
  const wire = await h.caller.chat.getVariantWire({ chatId: h.chatId, variantId: assistant.selectedVariantId });
  await routeTrpc(page, {
    ...serveCorpusProcedures(h.caller, SHELL_READS),
    "chat.getVariantWire": (input) => (input.variantId === assistant.selectedVariantId ? { ...wire, logprobs } : wire),
  });
  await mount<typeof VariantWireViewerStory>(`${STORIES}/VariantWireViewerStory`, { chatId: h.chatId, variantId: assistant.selectedVariantId });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(WIRE_VIEWER_TITLE);
  await check(dialog);
}

test("a reply's stored token scores show each token with its chance and the alternatives it weighed", async ({ mount, page }) => {
  await withViewer({ mount, page }, SCORED, async (dialog) => {
    await expect(dialog).toContainText(wireTokenScoresHeading(SCORED.length));
    for (const scored of SCORED) {
      await expect(dialog).toContainText(logprobLine(scored));
    }
  });
});

test("a reply that stored no scores shows no scores section", async ({ mount, page }) => {
  await withViewer({ mount, page }, null, async (dialog) => {
    // Positive control: the wire body has loaded (its intro is drawn), so the missing section is the scores' own.
    await expect(dialog.locator('[data-slot="wire-intro"]')).toBeVisible();
    await expect(dialog).not.toContainText(WIRE_TOKEN_SCORES_NAME);
  });
});
