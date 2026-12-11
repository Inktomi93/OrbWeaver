// @subject packages/client/src/features/chat/components/variant-wire-viewer.tsx
// What this reply sent shows the reply's stored token scores for the host: each token with its chance and the alternatives it
// weighed. A reply that stored none shows no scores section. The turn runs on the composed server: the scores are the ones a
// scoring corpus reply streamed and the engine stored, read back through the production wire read.

import { logprobLine } from "@orb/client/lib";
import { createCharacterSchema } from "@orb/contracts/character";
import type { TokenLogprob } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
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
const REPLY = "Hello";
const DEPTH = 2;
const SCORED: readonly TokenLogprob[] = [
  { token: "Hel", logprob: Math.log(0.9), top: [{ token: "Hi", logprob: Math.log(0.08) }] },
  { token: "lo", logprob: Math.log(0.5), top: [] },
];

/** Mount the viewer over a real reply, scored by the corpus provider when `scored` and plain otherwise, and run `check` while the server is still up. */
async function withViewer(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  scored: boolean,
  check: (dialog: Locator) => Promise<void>,
): Promise<void> {
  await using construction = new AsyncDisposableStack();
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: REPLY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: REPLY, toolCalls: [], scoredTokens: SCORED }),
  });
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      promptConfig: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, ...(scored ? { logprobs: DEPTH } : {}) } }),
      characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "A bold knight." })],
      providerFetch: (input, init) => physical.execute(new Request(input, init)),
    }),
  );
  if (scored) {
    // The corpus connection, stating the route's logprob depth as a user's own declaration would.
    const connection = await h.root.services.connection.create({
      principal: h.owner,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] }, logprobs: { maxDepth: 20 } },
        server: { detectServer: false },
      },
    });
    await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: connection.id });
  }
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hello" });
  const assistant = sent.messages.find((message) => message.role === "assistant");
  if (assistant === undefined) {
    throw new Error("the turn produced no assistant message");
  }
  await routeTrpc(page, serveCorpusProcedures(h.caller, [...SHELL_READS, "chat.getVariantWire"]));
  await mount<typeof VariantWireViewerStory>(`${STORIES}/VariantWireViewerStory`, { chatId: h.chatId, variantId: assistant.selectedVariantId });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(WIRE_VIEWER_TITLE);
  await check(dialog);
}

test("a reply's stored token scores show each token with its chance and the alternatives it weighed", async ({ mount, page }) => {
  await withViewer({ mount, page }, true, async (dialog) => {
    await expect(dialog).toContainText(wireTokenScoresHeading(SCORED.length));
    for (const scored of SCORED) {
      await expect(dialog).toContainText(logprobLine(scored));
    }
  });
});

test("a reply that stored no scores shows no scores section", async ({ mount, page }) => {
  await withViewer({ mount, page }, false, async (dialog) => {
    // Positive control: the wire body has loaded (its intro is drawn), so the missing section is the scores' own.
    await expect(dialog.locator('[data-slot="wire-intro"]')).toBeVisible();
    await expect(dialog).not.toContainText(WIRE_TOKEN_SCORES_NAME);
  });
});
