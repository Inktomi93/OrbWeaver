// The hatch prompt (D362) through the production app root over a corpus root: the instance switch is on by default, so a
// user who can speak and has not hatched is asked once per visit. "Not now" asks again on a later visit until the cap,
// "Don't ask again" never asks again and leaves the Den on the rail, an instance switched off never asks, and "Hatch my
// buddy" opens the Den, whose hatch is the opt-in. Layer: CT, because the subject is what the shell shows a viewer and
// where its answers land. Red: a prompt that asks again in the same visit, ignores the stored answer or the switch, or
// whose hatch lands anywhere but the Den's hatch. The Den's Hatch only opens the hatch popup there, so the control that
// waits for a model is the popup's own Hatch, never the trigger.
// @subject packages/client/src/features/buddy/anchors/hatch-prompt-dialog.tsx

import { connectionSummary } from "@orb/client/lib";
import { BUDDY_HATCH_PROMPT_ASKS_MAX, BUDDY_HATCH_PROMPT_NEVER } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, routeOrbSocket, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME, LIGHT_TONE_THEME } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { TEST_BASE_URL, TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_HATCH_ACTION,
  DEN_HATCH_NEEDS_MODEL,
  DEN_HATCH_TITLE,
  DEN_SECTION_LABEL,
  HATCH_CONFIRM_ACTION,
  HATCH_PROMPT_HATCH,
  HATCH_PROMPT_NEVER,
  HATCH_PROMPT_NOT_NOW,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { hatchThroughPopup, openHatchPopup } from "./_hatch-drive.ts";
import type { BuddyShellStory } from "./_shell-stories.tsx";

type Caller = Awaited<ReturnType<Awaited<ReturnType<typeof createCorpusHarness>>["internalCallerFor"]>>;
type CorpusPlayback = Parameters<typeof createShellAmbientReads>[0];

const STORY = "tests/client/features/buddy/_shell-stories/BuddyShellStory";
const MEET = CONFIG_CATALOG.buddy.meet;
const BUDDY_PROCEDURES = [
  "settings.updateUserSettingsSection",
  "buddy.hatch",
  "buddy.hatchModels",
  "buddy.companion",
  "buddy.greet",
  "buddy.listSessions",
  "buddy.listProposals",
  "buddy.transcript",
  "buddy.chatTranscript",
  "buddy.reviewDrafts",
  "buddy.context",
  "buddy.budget",
  "buddy.grants",
  "buddy.setGrants",
  "buddy.listMemories",
] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

test.use({ viewport: { width: 1280, height: 900 } });

function prompt(page: Page): Locator {
  return page.getByRole("dialog", { name: MEET.label, exact: true });
}

/** The owner's shell over the root: its ambient reads from the capture, and every read and write the prompt and the Den send
 *  answered live by the owner's own caller. */
async function serveShell(page: Page, corpus: CorpusPlayback, caller: Caller): Promise<void> {
  const viewer = await caller.sessions.me();
  await page.unrouteAll();
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, viewer.userId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...BUDDY_PROCEDURES]),
    ...STREAM_ROUTES,
  });
  await routeOrbSocket(page);
}

/** Mount the app root and wait until the shell has read the two answers the prompt asks from, so an absent prompt is one
 *  that decided not to ask rather than one still loading. */
async function visit(page: Page, mountRoot: () => Promise<unknown>): Promise<void> {
  const read = (procedure: string): Promise<unknown> => page.waitForResponse((response) => response.url().includes(procedure));
  const reads = Promise.all([read("buddy.status"), read("settings.getUserSettings")]);
  await mountRoot();
  await reads;
  // An open prompt makes the shell inert, so the rail entry is found whether or not the accessibility tree holds it.
  await expect(page.getByRole("button", { name: DEN_SECTION_LABEL, exact: true, includeHidden: true })).toHaveCount(1);
}

/** The corpus owner, back to a user who has not answered the prompt: the capture models an established user who chose
 *  "Don't ask again", and these cases start before any answer. */
async function unanswered(root: Awaited<ReturnType<typeof createCorpusHarness>>): Promise<Caller> {
  const caller = await root.internalCallerFor(root.ownerId);
  expect(await storedAnswer(caller)).toBe(BUDDY_HATCH_PROMPT_NEVER);
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { hatchPrompt: 0 } });
  return caller;
}

async function storedAnswer(caller: Caller): Promise<number | typeof BUDDY_HATCH_PROMPT_NEVER> {
  return (await caller.settings.getUserSettings()).config.buddy.hatchPrompt;
}

test("a user who has not hatched is asked once in a visit, with what the buddy can do and that it is optional", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));

  const dialog = prompt(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(MEET.teach.summary, { exact: true })).toBeVisible();
  for (const line of MEET.teach.affects) {
    await expect(dialog.getByRole("listitem").filter({ hasText: line })).toHaveCount(1);
  }

  // Escape is an answer like "Not now": the prompt stays closed while the user moves around the shell.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => storedAnswer(caller)).toBe(1);
  await page.getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
  await expect(page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("Not now asks again on each later visit until the cap, then stops asking", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  for (let answered = 0; answered < BUDDY_HATCH_PROMPT_ASKS_MAX; answered += 1) {
    await serveShell(page, corpus, caller);
    await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
    await prompt(page).getByRole("button", { name: HATCH_PROMPT_NOT_NOW, exact: true }).click();
    await expect(prompt(page)).toHaveCount(0);
    await expect.poll(() => storedAnswer(caller)).toBe(answered + 1);
  }

  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(prompt(page)).toHaveCount(0);
});

test("a user who is already in the Den is not asked over its own hatch form", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await prompt(page).getByRole("button", { name: HATCH_PROMPT_NOT_NOW, exact: true }).click();
  await expect.poll(() => storedAnswer(caller)).toBe(1);
  await page.getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();

  // The next visit opens on the Den, which has the hatch itself, so the prompt that would ask again stays quiet.
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
  await expect(prompt(page)).toHaveCount(0);
  expect(await storedAnswer(caller)).toBe(1);
});

test("Don't ask again never asks again, and the Den stays on the rail", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await prompt(page).getByRole("button", { name: HATCH_PROMPT_NEVER, exact: true }).click();
  await expect.poll(() => storedAnswer(caller)).toBe(BUDDY_HATCH_PROMPT_NEVER);

  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(prompt(page)).toHaveCount(0);
  await page.getByRole("button", { name: DEN_SECTION_LABEL, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
});

test("an instance with the buddy switched off never asks; switched back on, it does", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(prompt(page)).toHaveCount(0);
  expect(await storedAnswer(caller)).toBe(0);

  await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(prompt(page)).toBeVisible();
});

test("Hatch my buddy opens the Den's hatch, which hatches on the model picked there, and a hatched buddy is never asked about again", async ({
  corpus,
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const caller = await unanswered(root);
  const tooled = await caller.connection.create({
    providerId: TEST_PROVIDER_ID,
    credentialId: null,
    baseUrl: TEST_BASE_URL,
    model: "corpus-buddy-tools-v1",
    allowBackground: true,
    // The hatch judges the model it is born with: tool calls and background work for the role, and a stated window so the
    // loop does not compact on a guessed one.
    declared: {
      kind: "generation",
      features: { detectServer: false },
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
    },
  });
  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await prompt(page).getByRole("button", { name: HATCH_PROMPT_HATCH, exact: true }).click();
  await expect(prompt(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: DEN_SECTION_LABEL, exact: true })).toHaveAttribute("aria-current", "page");

  // The popup's Hatch waits and says why until a model is picked; the Den's trigger only opens the popup.
  const popup = await openHatchPopup(page);
  const hatch = popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true });
  await expect(hatch).toBeDisabled();
  await expect(hatch).toHaveAccessibleDescription(DEN_HATCH_NEEDS_MODEL);
  await hatchThroughPopup(page, { model: connectionSummary(tooled), opened: true });
  await expect.poll(async () => (await caller.buddy.status()).hatched).toBe(true);
  // Hatching is its own answer; the stored count stays as it was.
  expect(await storedAnswer(caller)).toBe(0);

  await serveShell(page, corpus, caller);
  await visit(page, () => mount<typeof BuddyShellStory>(STORY, {}));
  await expect(prompt(page)).toHaveCount(0);
});

// The looks the prompt is shot in: Hearth, a dark and a light seed, and a dark and a light custom theme the user selects.
const LOOKS = [
  { name: "hearth" },
  { name: "mocha", seed: "mocha" },
  { name: "light", seed: "light" },
  { name: "custom-dark", override: DARK_CUSTOM_THEME },
  { name: "custom-light", override: LIGHT_TONE_THEME },
] as const satisfies readonly { readonly name: string; readonly seed?: string; readonly override?: object }[];
const REGIMES = [
  { name: "desktop", viewport: { width: 960, height: 800 } },
  { name: "phone", viewport: { width: 342, height: 760 } },
] as const;

for (const look of LOOKS) {
  for (const regime of REGIMES) {
    test(`the prompt in the ${look.name} look at ${regime.name} width`, async ({ corpus, mount, page }, testInfo) => {
      await using root = await createCorpusHarness();
      const caller = await unanswered(root);
      if ("override" in look) {
        const theme = await caller.settings.createTheme({ name: `Prompt ${look.name}`, override: look.override, css: "" });
        await caller.settings.updateUserSettingsSection({ section: "theme", patch: { selectedThemeId: theme.id } });
      }
      await page.setViewportSize(regime.viewport);
      await serveShell(page, corpus, caller);
      await mount<typeof BuddyShellStory>(STORY, {});
      await expect(prompt(page)).toBeVisible();
      if ("seed" in look) {
        // The providers apply the user's own appearance on mount, so the seed goes on after it.
        await page.evaluate((name) => {
          document.documentElement.dataset["theme"] = name;
        }, look.seed);
      }
      const box = await prompt(page).boundingBox();
      expect(box === null ? null : box.x + box.width).toBeLessThanOrEqual(regime.viewport.width);
      await testInfo.attach(`hatch-prompt-${look.name}-${regime.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  }
}
