// @subject packages/client/src/features/character/components/character-overview-card.tsx
// Entry: the character Overview tab mounted in the production shell, over a composed corpus root whose summarizer distilled one card. Layer: CT.
// Red: the card read only `character.get` and the newest thread, so a distilled card's overview and sub-genres never reached a reader.
import { contextToggleLabel } from "@orb/client/lib";
import { createCharacterSchema } from "@orb/contracts/character";
import { ownFunderOf } from "@orb/contracts/identity";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { CHARACTER_SEARCH_NAME } from "#client/components/shared-control-names.ts";
import {
  CHARACTER_ADDED_LABEL,
  CHARACTER_EDITOR_NAME,
  CHARACTER_HERO_NAME_FIELD_NAME,
  CHARACTER_LIBRARY_NAME,
  CHARACTER_OVERVIEW_TAB_LABEL,
  CHARACTER_SUBGENRES_LABEL,
  CHARACTER_SUMMARIZED_LABEL,
  CHARACTER_SUMMARY_KICKER,
} from "#client/features/character/lib/character-names.ts";

const STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const CONTEXT = '.shell-panel[data-panel-side="context"]';
const DISTILLATION_REPLY = "character_distillation";
const SCRIPTED_DISTILLATION = z.object({ overview: z.string(), subGenres: z.array(z.string()) });
const DISTILLED_NAME = "Summary keeper of the northern ledger";
const PLAIN_NAME = "Plain keeper of the southern ledger";

test.use({ viewport: { width: 1280, height: 720 } });

/** Picks a card from the docked library, then opens its Overview tab in the context pane. */
async function openOverviewOf(page: Page, name: string): Promise<void> {
  const search = page.getByRole("textbox", { name: CHARACTER_SEARCH_NAME, exact: true });
  await search.fill(name);
  await page.getByRole("list", { name: CHARACTER_LIBRARY_NAME, exact: true }).getByRole("button", { name, exact: true }).click();
  await expect(
    page.getByRole("form", { name: CHARACTER_EDITOR_NAME, exact: true }).getByRole("textbox", { name: CHARACTER_HERO_NAME_FIELD_NAME, exact: true }),
  ).toHaveValue(name);
  const context = page.locator(CONTEXT);
  if ((await context.getAttribute("data-panel-mode")) === "collapsed") {
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
  }
  await context.getByRole("tab", { name: CHARACTER_OVERVIEW_TAB_LABEL, exact: true }).click();
  await expect(context.getByRole("group", { name: CHARACTER_ADDED_LABEL, exact: true })).toBeVisible();
}

test("a distilled card's Overview shows its summary, sub-genres, and when and by which model it was written; an undistilled card shows none", async ({
  corpus,
  mount,
  page,
}) => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
  await seedCorpusConnections(root, await root.requestPrincipalFor(root.ownerId));
  const caller = await root.internalCallerFor(root.ownerId);
  const [distilled, plain] = await Promise.all(
    [DISTILLED_NAME, PLAIN_NAME].map((name, index) =>
      caller.character.create({
        input: createCharacterSchema.parse({ handle: `overview-summary-${String(index)}`, name, description: `${name} keeps the ledger.` }),
      }),
    ),
  );
  if (distilled === undefined || plain === undefined) {
    throw new Error("The production character verb returned no card");
  }
  const reply = CORPUS_STRUCTURED_REPLIES.get(DISTILLATION_REPLY);
  if (reply === undefined) {
    throw new Error("The corpus provider scripts no distillation reply");
  }
  const scripted = SCRIPTED_DISTILLATION.parse(JSON.parse(reply));
  await root.services.discovery.distillCharacters({
    signal: new AbortController().signal,
    ownerId: root.ownerId,
    funderUserId: ownFunderOf(await root.requestPrincipalFor(root.ownerId)),
    characterId: distilled.id,
  });
  const stored = await caller.discovery.characterSummary({ characterId: distilled.id });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, "tag.listTagFilterVocabulary"]),
  });
  await seedShellState(page, { activeSection: "characters", panelOverrides: { characters: { list: "docked", context: "collapsed" } } });
  await mount<typeof ShellAmbientStory>(STORY, {});

  await openOverviewOf(page, DISTILLED_NAME);
  const context = page.locator(CONTEXT);
  await expect(context.getByText(CHARACTER_SUMMARY_KICKER, { exact: true })).toBeVisible();
  await expect(context.getByText(scripted.overview, { exact: true })).toBeVisible();
  const subGenres = context.getByRole("group", { name: CHARACTER_SUBGENRES_LABEL, exact: true });
  for (const name of scripted.subGenres) {
    await expect(subGenres).toContainText(name);
  }
  await expect(context.getByRole("group", { name: CHARACTER_SUMMARIZED_LABEL, exact: true })).toContainText(stored?.model ?? "");

  // Positive control: the same shell over a card the pass has not reached prints no Summary group.
  await openOverviewOf(page, PLAIN_NAME);
  await expect(context.getByText(CHARACTER_SUMMARY_KICKER, { exact: true })).toHaveCount(0);
});
