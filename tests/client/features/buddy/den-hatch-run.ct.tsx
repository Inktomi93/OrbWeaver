// @subject packages/client/src/features/buddy/components/den-hatch-run.tsx
// The hatch run's steps in the Den's hatch form, served by a real root whose image and text models are scripted at their
// HTTP edge: the four lines drafted, edited and kept with the picture count shown before the first picture; the picture
// approved as shown before any animation opens; a failed animation named and drawn again alone; running left mirrored;
// and the sheet hatched into the drawings.

import { spawn } from "node:child_process";
import type { BUDDY_HATCH_MIRRORS } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, present } from "@orb/testkit/iso";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { HATCH_PET_TABS_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import { DRAW_PET_OWN_TAB, drawnPetLabel } from "#client/features/buddy/lib/fork-copy.ts";
import {
  HATCH_BRIEF_FIELD,
  HATCH_CANONICAL_ALT,
  HATCH_CANONICAL_APPROVE,
  HATCH_CANONICAL_DRAW,
  HATCH_DRAFT_ACTION,
  HATCH_LOCK_FIELDS,
  HATCH_PACK_ACTION,
  HATCH_PACK_REFUSED,
  HATCH_PACKED,
  HATCH_ROW_MIRROR,
  HATCH_ROW_NAMES,
  HATCH_ROW_PROBLEMS,
  HATCH_ROW_REDRAW,
  HATCH_ROWS_HEADING,
  HATCH_START_ACTION,
  HATCH_SYMMETRIC_FIELD,
  hatchCallsOwed,
  hatchMoodWarning,
} from "#client/features/buddy/lib/hatch-run-copy.ts";
import { HATCH_LOCK_FORMAT_NAME } from "#server/domain/buddy/verbs/hatch-run.ts";
import type { RowReply } from "../../../server/domain/buddy/hatch-wire.ts";
import { HATCH_IMAGE_MODEL, hatchWire, LOCK, PAINTED } from "../../../server/domain/buddy/hatch-wire.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 960;
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "buddy.hatchModels",
  "buddy.drawnPets",
  "buddy.hatchRun",
  "buddy.draftHatchLock",
  "buddy.startHatch",
  "buddy.drawHatchCanonical",
  "buddy.approveHatchCanonical",
  "buddy.drawHatchRow",
  "buddy.mirrorHatchRow",
  "buddy.packHatch",
  "assets.resolveBlobRefs",
] as const;
const MIRRORED_ROW = "running-left" satisfies keyof typeof BUDDY_HATCH_MIRRORS;
const DRAWN_ROWS = BUDDY_OWN_SHEET_ROWS.filter((row) => row !== MIRRORED_ROW);
const MOOD_WORD = "grumpy";
// A full run draws every row and packs the sheet on the scripted wire; the pack alone matters and loads the server.
const FULL_RUN_TIMEOUT_MS = 300_000;
const PACK_TIMEOUT_MS = 120_000;

type Harness = Awaited<ReturnType<typeof createServerHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

/** A root with the familiar switched on, and an unhatched user whose image role runs on the scripted wire. */
async function hatchRoot(wire: ReturnType<typeof hatchWire>): Promise<{ readonly root: Harness; readonly caller: Caller }> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false }));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await root.internalCallerFor((await root.actor()).id);
  const image = await caller.connection.create({
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: HATCH_IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { imageEdit: true, context: { window: 32_000 }, output: { modalities: ["image"] } },
      features: { detectServer: false, images: "images-api" },
    },
  });
  await caller.connection.setBinding({ task: "generateImage", connectionId: image.id });
  construction.move();
  return { root, caller };
}

/** Serve the Den's doors to the unhatched user at the desktop width the hatch form reads at. */
async function serveHatch(page: Page, corpus: CorpusPlayback, caller: Caller): Promise<void> {
  await serveDenDoors({ page, corpus }, caller, PROCEDURES);
  await denViewport(page, WIDTH);
}

async function openOwnTab(page: Page): Promise<void> {
  await page.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }).getByRole("tab", { name: DRAW_PET_OWN_TAB, exact: true }).click();
}

const rowOf = (page: Page, row: keyof typeof HATCH_ROW_NAMES): ReturnType<Page["locator"]> =>
  page.locator('[data-slot="den-hatch-row"]').filter({ has: page.getByText(HATCH_ROW_NAMES[row], { exact: true }) });

test("the four lines are drafted, edited and kept, and the count of pictures shows before the first is drawn", async ({ corpus, mount, page }) => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan, new Map([[HATCH_LOCK_FORMAT_NAME, JSON.stringify(LOCK)]]));
  const { root, caller } = await hatchRoot(wire);
  await using _root = root;
  const text = await caller.connection.create({
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: true } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: "summarize", connectionId: text.id });
  await serveHatch(page, corpus, caller);
  await mount<typeof DenStory>(STORY, {});
  await openOwnTab(page);

  await expect(page.getByRole("button", { name: HATCH_DRAFT_ACTION, exact: true })).toBeDisabled();
  await page.getByRole("textbox", { name: HATCH_BRIEF_FIELD, exact: true }).fill("a grey blob");
  await page.getByRole("button", { name: HATCH_DRAFT_ACTION, exact: true }).click();
  await expect(page.getByRole("textbox", { name: HATCH_LOCK_FIELDS.identity, exact: true })).toHaveValue(LOCK.identity);
  const face = page.getByRole("textbox", { name: HATCH_LOCK_FIELDS.expression, exact: true });
  await face.fill(`${LOCK.expression}, ${MOOD_WORD}`);
  await expect(page.getByText(hatchMoodWarning([MOOD_WORD]), { exact: true })).toBeVisible();
  await page.getByRole("switch", { name: HATCH_SYMMETRIC_FIELD, exact: true }).click();
  // Nothing is paid for until the lines are kept, and the count says what the run will spend.
  expect(wire.generations).toStrictEqual([]);
  await page.getByRole("button", { name: HATCH_START_ACTION, exact: true }).click();
  await expect(page.getByText(hatchCallsOwed(1 + DRAWN_ROWS.length), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: HATCH_CANONICAL_DRAW, exact: true })).toBeVisible();
  expect(await caller.buddy.hatchRun()).toMatchObject({ lock: { ...LOCK, expression: `${LOCK.expression}, ${MOOD_WORD}` }, symmetric: true });
  expect(wire.generations).toStrictEqual([]);
});

test("the picture is approved as shown, and only then do the animations open", async ({ corpus, mount, page }) => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan);
  const { root, caller } = await hatchRoot(wire);
  await using _root = root;
  await caller.buddy.startHatch({ lock: LOCK, symmetric: false });
  await serveHatch(page, corpus, caller);
  await mount<typeof DenStory>(STORY, {});
  await openOwnTab(page);

  await expect(page.getByText(hatchCallsOwed(1 + BUDDY_OWN_SHEET_ROWS.length), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: HATCH_CANONICAL_DRAW, exact: true }).click();
  await expect(page.getByRole("img", { name: HATCH_CANONICAL_ALT, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: HATCH_ROWS_HEADING, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: HATCH_CANONICAL_APPROVE, exact: true }).click();
  await expect(page.getByRole("heading", { name: HATCH_ROWS_HEADING, exact: true })).toBeVisible();
  await expect(page.getByText(hatchCallsOwed(BUDDY_OWN_SHEET_ROWS.length), { exact: true })).toBeVisible();
  expect(wire.generations).toHaveLength(1);
});

test("a failed animation is named and drawn again alone, running left is mirrored, and the sheet hatches into the drawings", async ({
  corpus,
  mount,
  page,
}) => {
  test.setTimeout(FULL_RUN_TIMEOUT_MS);
  using plan = finiteReplies<RowReply>("rows", [
    ...DRAWN_ROWS.map((row): RowReply => (row === "waving" ? { row, background: PAINTED } : { row })),
    { row: "waving" },
  ]);
  const wire = hatchWire(plan);
  const { root, caller } = await hatchRoot(wire);
  await using _root = root;
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  const canonical = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: canonical });
  for (const row of DRAWN_ROWS) {
    await caller.buddy.drawHatchRow({ row });
  }
  await serveHatch(page, corpus, caller);
  await mount<typeof DenStory>(STORY, {});
  await openOwnTab(page);

  // Every row is drawn but the one a symmetric design mirrors, which costs no picture.
  await expect(page.getByText(hatchCallsOwed(0), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: HATCH_PACK_ACTION, exact: true })).toBeDisabled();
  await rowOf(page, MIRRORED_ROW).getByRole("button", { name: HATCH_ROW_MIRROR, exact: true }).click();
  await expect(page.getByRole("button", { name: HATCH_PACK_ACTION, exact: true })).toBeEnabled();

  await page.getByRole("button", { name: HATCH_PACK_ACTION, exact: true }).click();
  await expect(page.getByText(HATCH_PACK_REFUSED, { exact: true })).toBeVisible();
  await expect(rowOf(page, "waving").getByText(HATCH_ROW_PROBLEMS["background-kept"], { exact: true })).toBeVisible();

  await rowOf(page, "waving").getByRole("button", { name: HATCH_ROW_REDRAW, exact: true }).click();
  await expect(rowOf(page, "waving").getByText(HATCH_ROW_PROBLEMS["background-kept"], { exact: true })).toHaveCount(0);
  expect(wire.edits).toStrictEqual([...DRAWN_ROWS, "waving"]);
  await page.getByRole("button", { name: HATCH_PACK_ACTION, exact: true }).click();
  await expect(page.getByText(HATCH_PACKED, { exact: true })).toBeVisible({ timeout: PACK_TIMEOUT_MS });
  await expect(page.getByRole("radio", { name: drawnPetLabel(1), exact: true })).toBeVisible();
});
