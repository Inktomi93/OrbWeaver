import { testId } from "@orb/client/lib";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { actionGroupGeometry, resolvedLength, settledBox } from "@orb/testkit/browser/spec";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { ENLARGED_APPEARANCE_SETTINGS } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import type { Locator, Page, TestInfo } from "@playwright/test";
import {
  ACCOUNTING_AVERAGES_TEXT,
  ACCOUNTING_CHARACTER_TEXT,
  ACCOUNTING_COUNTED_ITEMS,
  ACCOUNTING_COUNTED_NAME,
  ACCOUNTING_COVERAGE_NAME,
  ACCOUNTING_IDENTITY_TEXT,
  ACCOUNTING_LIBRARY_TEXT,
  ACCOUNTING_NOT_COUNTED_ITEMS,
  ACCOUNTING_NOT_COUNTED_NAME,
  ACCOUNTING_PRICES_TEXT,
  ACCOUNTING_RETENTION_TEXT,
  ACCOUNTING_SUMMARY_TEXT,
} from "#client/features/stats/lib/analytics-copy.ts";
import {
  ANALYTICS_ACTIVITY_HEADING,
  ANALYTICS_ALL_TIME_HEADING,
  ANALYTICS_GENERATIONS_HEADING,
  ANALYTICS_MODELS_SCOPE_REASON,
  ANALYTICS_REPLY_SPEED_HEADING,
  libraryScopeNotice,
} from "#client/features/stats/lib/analytics-names.ts";
import type { AccountingCoverageStory } from "./_accounting-coverage-stories.tsx";

const STORY = "tests/client/features/stats/components/_accounting-coverage-stories/AccountingCoverageStory";
const IDENTITY = ACCOUNTING_IDENTITY_TEXT;
const SUMMARY = ACCOUNTING_SUMMARY_TEXT;
const PRICES = ACCOUNTING_PRICES_TEXT;
const RETENTION = ACCOUNTING_RETENTION_TEXT;
const LIBRARY = ACCOUNTING_LIBRARY_TEXT;
const CHARACTER = ACCOUNTING_CHARACTER_TEXT;
const AVERAGES = ACCOUNTING_AVERAGES_TEXT;

// Compare actual content positions independently of native focus scrolling within each production scroller.
async function contentPosition(scroller: Locator, target: Locator): Promise<number> {
  const [host, subject] = await Promise.all([settledBox(scroller), settledBox(target)]);
  return subject.y - host.y + (await scroller.evaluate((node) => node.scrollTop));
}

interface ReadingSubject {
  readonly pane: Locator;
  readonly following: Locator;
  readonly scroller: Locator;
  readonly characterOnly: boolean;
}

function readingSubjects(page: Page, view: "paired" | "content" | "models", characterOnly: boolean): readonly ReadingSubject[] {
  const subjects: ReadingSubject[] = [];
  if (view !== "models") {
    const pane = page.locator('[data-slot="accounting-content-subject"]');
    subjects.push({
      pane,
      following: pane.getByRole("heading", { name: characterOnly ? ANALYTICS_ACTIVITY_HEADING : ANALYTICS_ALL_TIME_HEADING, exact: true }),
      scroller: pane.locator('[data-slot="analytics-content"]'),
      characterOnly,
    });
  }
  if (view !== "content") {
    const pane = page.locator('[data-slot="accounting-models-subject"]');
    subjects.push({
      pane,
      following: pane.getByRole("heading", { name: characterOnly ? ANALYTICS_GENERATIONS_HEADING : ANALYTICS_REPLY_SPEED_HEADING, exact: true }),
      scroller: pane.getByTestId(testId("analyticsModelsTab")),
      characterOnly: false,
    });
  }
  return subjects;
}

async function expectIndependentDisclosure(subject: ReadingSubject, others: readonly Locator[], testInfo: TestInfo): Promise<void> {
  const { pane, following, scroller, characterOnly } = subject;
  const page = pane.page();
  const notice = pane.locator('[data-slot="accounting-coverage"]');
  const trigger = notice.getByRole("button", { name: ACCOUNTING_COVERAGE_NAME, exact: true });
  await expect(notice.getByText(IDENTITY, { exact: true })).toBeVisible();
  await expect(following).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(notice.getByText(PRICES, { exact: true })).toBeVisible();
  await expect(notice.getByRole("list", { name: ACCOUNTING_COUNTED_NAME, exact: true }).getByRole("listitem")).toHaveText([...ACCOUNTING_COUNTED_ITEMS]);
  await expect(notice.getByRole("list", { name: ACCOUNTING_NOT_COUNTED_NAME, exact: true }).getByRole("listitem")).toHaveText([
    ...ACCOUNTING_NOT_COUNTED_ITEMS,
  ]);
  await expect(notice.getByText(`${characterOnly ? CHARACTER : LIBRARY} ${RETENTION}`, { exact: true })).toBeVisible();
  await expect(notice.getByText(AVERAGES, { exact: true })).toBeVisible();
  for (const other of others) {
    await expect(other).toHaveAttribute("aria-expanded", "false");
  }
  const expandedPosition = await contentPosition(scroller, following);
  await page.keyboard.press("Space");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  // All caveats remain accessible above; full paragraphs must leave the reading flow when closed.
  await expect(notice.getByText(PRICES, { exact: true })).toBeHidden();
  await expect(notice.getByRole("list", { name: ACCOUNTING_COUNTED_NAME, exact: true })).toBeHidden();
  await expect(notice.getByText(SUMMARY, { exact: true })).toBeVisible();
  await expect.poll(() => contentPosition(scroller, following)).toBeLessThan(expandedPosition);
  const geometry = await actionGroupGeometry(pane, [trigger]);
  await testInfo.attach(`accounting-disclosure-${characterOnly ? "character" : "library"}`, {
    body: JSON.stringify(geometry),
    contentType: "application/json",
  });
  expect(geometry.inlineOverflow).toBeLessThanOrEqual(1);
  const floor = await resolvedLength(page, `var(${TOKENS["size.control-sm"].cssVar})`, pane);
  expect(geometry.controls[0]?.height).toBeGreaterThanOrEqual(floor);
}

const REGIMES = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, width: 440, height: 620, mobile: false, fontScale: appearanceSettingsSchema.parse({}).fontScale },
  { name: "phone portrait", viewport: { width: 390, height: 844 }, width: 390, height: 640, mobile: true, fontScale: ENLARGED_APPEARANCE_SETTINGS.fontScale },
  { name: "phone landscape", viewport: { width: 844, height: 390 }, width: 844, height: 260, mobile: true, fontScale: ENLARGED_APPEARANCE_SETTINGS.fontScale },
] as const;

for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport, isMobile: regime.mobile, hasTouch: regime.mobile });
    const subjects = regime.mobile ? (["overview", "models", "character"] as const) : (["overview", "character"] as const);
    for (const subject of subjects) {
      const characterOnly = subject === "character";
      const singleView = subject === "models" ? "models" : "content";
      const view = regime.mobile ? singleView : "paired";
      const expectedScope = characterOnly && !regime.mobile ? [libraryScopeNotice(ANALYTICS_MODELS_SCOPE_REASON)] : [];
      test(`${subject} retains its own full accounting explanation behind the concise notice`, async ({ mount, page }, testInfo) => {
        await using root = await createCorpusHarness(undefined, { startJobs: false });
        const caller = await root.internalCallerFor(root.ownerId);
        const ranked = (await caller.stats.leaderboard({})).rows[0];
        if (ranked === undefined || !(await caller.stats.freshness()).hasData) {
          throw new Error("The committed corpus has no populated Insights control");
        }
        const appearance = appearanceSettingsSchema.parse({ fontScale: regime.fontScale });
        await caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
        await caller.settings.updateUserSettingsSection({ section: "theme", patch: { selectedThemeId: null } });
        await routeTrpc(
          page,
          serveCorpusProcedures(caller, [
            "sessions.me",
            "settings.getUserSettings",
            "stats.freshness",
            "stats.wrapped",
            "stats.timeseries",
            "stats.overview",
            "stats.momentum",
            "stats.byModel",
            "stats.embeddingCalls",
            "stats.latency",
            "stats.character",
            "character.get",
          ]),
        );
        await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark", forcedColors: "none" });
        await mount<typeof AccountingCoverageStory>(STORY, {
          appearance,
          characterId: characterOnly ? ranked.characterId : null,
          view,
          width: regime.width,
          height: regime.height,
        });
        const panes = readingSubjects(page, view, characterOnly);
        const coverage = page.locator('[data-slot="accounting-coverage"]');
        await expect(coverage).toHaveCount(panes.length);
        const triggers = await coverage.getByRole("button", { name: ACCOUNTING_COVERAGE_NAME, exact: true }).all();
        for (const trigger of triggers) {
          await expect(trigger).toHaveAttribute("aria-expanded", "false");
        }
        await expect(page.locator('[data-slot="analytics-library-scope"]')).toHaveText(expectedScope);
        for (const [index, pane] of panes.entries()) {
          await expectIndependentDisclosure(
            pane,
            triggers.filter((_, otherIndex) => otherIndex !== index),
            testInfo,
          );
        }
      });
    }
  });
}
