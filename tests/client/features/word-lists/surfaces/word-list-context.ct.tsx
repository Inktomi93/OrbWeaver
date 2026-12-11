// @subject packages/client/src/features/word-lists/components/word-list-context-body.tsx
// The Word lists member's context pane body, on a fresh database (the committed corpus predates the library): it names the
// presets that use the list first, then what the Chat connection does with its phrases, led by counts under the
// connection's own name, and with no Chat model it says so with a door to Model roles instead of counting. The About body of a ban or strong
// push-down lists the phrases that can wreck replies, each with why, and a shipped list names its source with an address that opens it.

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
import type { WordListAboutStory, WordListContextStory } from "./_word-lists-stories.tsx";

const STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListContextStory";
const ABOUT_STORY = "tests/client/features/word-lists/surfaces/_word-lists-stories/WordListAboutStory";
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
  const view = await mount<typeof WordListAboutStory>(ABOUT_STORY, { listId: banned.id });
  const risks = page.locator('[data-slot="word-list-risks"]');
  await expect(risks).toContainText(wordRiskHeading(RISKY.length));
  // Each risky phrase is one list item that leads with the phrase.
  await expect(risks.getByRole("listitem")).toHaveCount(RISKY.length);
  for (const { phrase, risk } of RISKY) {
    await expect(risks.getByRole("listitem").filter({ hasText: `“${phrase}”` })).toContainText(wordRiskLine(risk, WORD_EFFECT_BAN));
  }
  await expect(risks).not.toContainText("tapestry");

  // A push-down that mild risks nothing: the same pane, switched to the mild list, shows no risks.
  await view.update({ listId: mild.id });
  await expect(risks).toHaveCount(0);
});

test("a shipped list names its source and licence, and a list the user made names none", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const { caller, listId } = await prepare(page, root);
  await root.app.contentSeeder.ensureSeeded(await root.principalFor(root.ownerId));
  const shipped = (await caller.wordLists.list()).find((list) => list.source !== null);
  if (shipped?.source === null || shipped === undefined) {
    throw new Error("the owner's seed landed no shipped list");
  }

  const view = await mount<typeof WordListAboutStory>(ABOUT_STORY, { listId: shipped.id });
  const source = page.locator('[data-slot="word-list-source"]');
  await expect(source).toContainText(wordSourceLine(shipped.source));
  await expect(source).toContainText(wordLicenceLine("Apache-2.0"));
  // The address opens the source in a new tab, and it wraps whole inside the pane instead of clipping.
  const address = source.getByRole("button", { name: shipped.source.url, exact: true });
  // The browser's window.open is the external edge: the case records what the press asks it to open and where.
  await page.evaluate(() => {
    const asked: [string, string][] = [];
    Reflect.set(globalThis, "askedToOpen", asked);
    globalThis.open = (url, _target, features): null => {
      asked.push([String(url), features ?? ""]);
      return null;
    };
  });
  await address.click();
  await expect.poll(() => page.evaluate<unknown>(() => Reflect.get(globalThis, "askedToOpen"))).toEqual([[shipped.source.url, "noreferrer"]]);
  const clipped = await source.locator('[data-slot="copy-button-subject"]').evaluate((node) => node.scrollWidth > node.clientWidth + 1);
  expect(clipped).toBe(false);
  await view.update({ listId });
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

test("a source address that is not a plain web address shows as text with no Open", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const principal = await root.principalFor(root.ownerId);
  const source = { name: "restored", author: "Someone", licence: "MIT" } as const;
  const odd = [
    { name: "Scripted", url: "javascript:alert(1)" },
    { name: "Credentialed", url: "https://bank.example@elsewhere.test/page" },
    { name: "Plain", url: "https://example.test/list" },
  ] as const;
  const ids = new Map<string, WordListId>();
  for (const { name, url } of odd) {
    const made = await root.services.wordLists.create({ principal, name, effect: -1, entries: ["delve"], source: { ...source, url } });
    ids.set(name, made.id);
  }
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  const scripted = ids.get("Scripted");
  const credentialed = ids.get("Credentialed");
  const plain = ids.get("Plain");
  if (scripted === undefined || credentialed === undefined || plain === undefined) {
    throw new Error("the lists were not created");
  }
  const view = await mount<typeof WordListAboutStory>(ABOUT_STORY, { listId: plain });
  const source_ = page.locator('[data-slot="word-list-source"]');
  // The control: a plain https address is offered to open.
  await expect(source_.getByRole("button", { name: "https://example.test/list", exact: true })).toBeVisible();
  for (const { id, url } of [
    { id: scripted, url: "javascript:alert(1)" },
    { id: credentialed, url: "https://bank.example@elsewhere.test/page" },
  ]) {
    await view.update({ listId: id });
    await expect(source_.getByText(url, { exact: true })).toBeVisible();
    await expect(source_.getByRole("button", { name: url, exact: true })).toHaveCount(0);
  }
});
