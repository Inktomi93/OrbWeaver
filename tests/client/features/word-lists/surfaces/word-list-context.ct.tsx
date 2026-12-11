// @subject packages/client/src/features/word-lists/components/word-list-context-body.tsx
// The Word lists member's context pane body, on a fresh database (the committed corpus predates the library): it names the
// presets that use the list first, then what the Chat connection does with its phrases, led by counts under the
// connection's own name, and with no Chat model it says so with a door to Model roles instead of counting. A ban or strong
// push-down lists the phrases that can wreck replies, each with why.

import { connectionSummary, MODEL_ROLES_OPEN_NAME } from "@orb/client/lib";
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { WORD_NO_CHAT_CONNECTION, wordLicenceLine, wordSourceLine } from "#client/lib/word-lists-names.ts";
import type { WordRisk } from "#client/lib/word-risk.ts";
import { wordRiskHeading, wordRiskLine } from "#client/lib/word-risk.ts";
import { wordUnusedLine } from "#client/lib/word-vocabulary.ts";
import type { WordListContextStory } from "./_word-lists-stories.tsx";

const STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListContextStory";
const PROCEDURES = [...SECTION_PROCEDURES, "wordLists.list", "wordLists.get", "wordLists.usage", "wordLists.status", "preset.list"] as const;
const PRESET = "Uses slop (main)";
const LIST = "Slop";
const PHRASES = ["a testament to", "delve", "tapestry"] as const;
const HOSTED = "Hosted gpt-4o";
// One phrase per risk, each told apart by its own risk alone.
const RISKY: readonly { readonly phrase: string; readonly risk: WordRisk }[] = [
  { phrase: "...", risk: "punctuation" },
  { phrase: "because", risk: "common" },
  { phrase: "zq", risk: "short" },
];

type Root = Awaited<ReturnType<typeof createServerHarness>>;

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** Seeds the list and a preset that attaches it, and serves the pane's reads. */
async function prepare(page: Page, root: Root): Promise<{ readonly caller: Awaited<ReturnType<Root["internalCallerFor"]>>; readonly listId: WordListId }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: LIST, effect: WORD_EFFECT_BAN, entries: [...PHRASES] });
  await caller.preset.create({ name: PRESET, kind: "generation", config: { ...DEFAULT_PROMPT_CONFIG, params: { wordLists: [LIST] } } });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  return { caller, listId: list.id };
}

test("the pane names the preset that uses the list, then counts what the hosted Chat connection does with it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const { caller, listId } = await prepare(page, root);
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: "synthetic-context-key" });
  const hosted = await caller.connection.create({ providerId: OPENAI_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model: "gpt-4o", label: HOSTED });
  await caller.connection.setBinding({ task: "chat", connectionId: hosted.id });
  await mount<typeof WordListContextStory>(STORY, { listId });

  const usedBy = page.locator('[data-slot="word-list-used-by"]');
  await expect(usedBy).toContainText("Used by presets · 1");
  // A preset name with its own parentheses reads once: the use rides after a dash.
  await expect(usedBy).toContainText(`${PRESET} – attached`);
  const status = page.locator('[data-slot="word-list-connection-status"]');
  await expect(status).toContainText(`On ${HOSTED}`);
  // Every phrase shares one reason, and the pane says it under the count.
  await expect(status).toContainText(wordUnusedLine(PHRASES.length, "metered"));
});

test("an own server's heading names the row as the Connections list does, label and model", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const { caller, listId } = await prepare(page, root);
  const row = { label: "VLLM", model: "words-model" };
  const local = await caller.connection.create({ providerId: VLLM_PROVIDER_ID, credentialId: null, baseUrl: "http://127.0.0.1:8080/v1", ...row });
  await caller.connection.setBinding({ task: "chat", connectionId: local.id });
  await mount<typeof WordListContextStory>(STORY, { listId });
  await expect(page.locator('[data-slot="word-list-connection-status"]')).toContainText(`On ${connectionSummary(row)}`);
});

test("the pane lists each phrase that can wreck replies at the list's ban with why, and a mild list warns of none", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const entries = [...RISKY.map(({ phrase }) => phrase), "tapestry"];
  const banned = await caller.wordLists.create({ name: "Bans", effect: WORD_EFFECT_BAN, entries });
  const mild = await caller.wordLists.create({ name: "Mild", effect: -1, entries });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  const view = await mount<typeof WordListContextStory>(STORY, { listId: mild.id });
  const risks = page.locator('[data-slot="word-list-risks"]');
  // The mild list's pane is drawn, in the same render as its risks would be, and a push-down that mild risks nothing.
  await expect(page.locator('[data-slot="word-list-context-body"]')).toBeVisible();
  await expect(risks).toHaveCount(0);

  await view.update({ listId: banned.id });
  await expect(risks).toContainText(wordRiskHeading(RISKY.length));
  for (const { phrase, risk } of RISKY) {
    await expect(risks).toContainText(`“${phrase}”. ${wordRiskLine(risk, WORD_EFFECT_BAN)}`);
  }
  await expect(risks).not.toContainText("tapestry");
});

test("a shipped list names its source and licence, and a list the user made names none", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const { caller, listId } = await prepare(page, root);
  await root.app.contentSeeder.ensureSeeded(await root.principalFor(root.ownerId));
  const shipped = (await caller.wordLists.list()).find((list) => list.source !== null);
  if (shipped?.source === null || shipped === undefined) {
    throw new Error("the owner's seed landed no shipped list");
  }

  const view = await mount<typeof WordListContextStory>(STORY, { listId: shipped.id });
  const source = page.locator('[data-slot="word-list-source"]');
  await expect(source).toContainText(wordSourceLine(shipped.source));
  await expect(source).toContainText(wordLicenceLine("Apache-2.0"));
  await expect(source).toContainText("https://github.com/sam-paech/antislop-sampler");
  await view.update({ listId });
  await expect(page.locator('[data-slot="word-list-used-by"]')).toContainText(`${PRESET} – attached`);
  await expect(source).toHaveCount(0);
});

test("with no Chat model the pane says so and opens Model roles instead of counting", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const { listId } = await prepare(page, root);
  await mount<typeof WordListContextStory>(STORY, { listId });
  await expect(page.getByText(WORD_NO_CHAT_CONNECTION, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: MODEL_ROLES_OPEN_NAME })).toBeVisible();
  await expect(page.locator('[data-slot="word-list-connection-status"]')).toHaveCount(0);
});
