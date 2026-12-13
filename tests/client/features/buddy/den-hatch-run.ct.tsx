// @subject packages/client/src/features/buddy/components/den-hatch-run.tsx
// The hatch run's steps in the hatch popup's Draw my own look, served by a real root whose image and text models are
// scripted at their HTTP edge: the four lines drafted, edited and kept with the picture count shown before the first
// picture; the picture approved as shown before any animation opens; a failed animation named and drawn again alone;
// running left mirrored; and the sheet hatched into the drawings. The run is the popup's, never the Den's, so every case
// opens the popup and chooses that look first.

import { spawn } from "node:child_process";
import type { BUDDY_HATCH_MIRRORS } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { DEN_NO_SESSION_TITLE } from "#client/features/buddy/lib/buddy-copy.ts";
import { drawnPetLabel } from "#client/features/buddy/lib/fork-copy.ts";
import {
  HATCH_BRIEF_FIELD,
  HATCH_CANONICAL_ALT,
  HATCH_CANONICAL_APPROVE,
  HATCH_CANONICAL_DRAW,
  HATCH_DRAFT_ACTION,
  HATCH_DRAFT_NEEDS_BRIEF,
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
import type { RowReply } from "../../../server/domain/buddy/hatch-wire.ts";
import { HATCH_IMAGE_MODEL, hatchWire, LOCK, LOCK_DRAFT_REPLIES, PAINTED } from "../../../server/domain/buddy/hatch-wire.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, serveDenDoors } from "./_buddy-world.ts";
import { chooseDrawnHatch, hatchThroughPopup, openHatchPopup } from "./_hatch-drive.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 960;
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "buddy.hatchModels",
  "buddy.hatch",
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
const BUILDER_LABEL = "Builder";
// A full run draws every row and packs the sheet on the scripted wire; the pack alone matters and loads the server.
const FULL_RUN_TIMEOUT_MS = 300_000;
const PACK_TIMEOUT_MS = 120_000;

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

/** A corpus root with the familiar switched on, whose unhatched owner (the viewer the shell's captured reads were taken
 *  as) has an image role on the scripted wire. */
async function hatchRoot(wire: ReturnType<typeof hatchWire>): Promise<{ readonly root: Harness; readonly caller: Caller }> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createCorpusHarness(undefined, {
      pluginSpawn: spawn,
      providerFetch: wire.execute,
      startJobs: false,
      // The scripted endpoint resolves to a public peer, so the hatch's model judge reaches it as it would a real one.
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const image = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: HATCH_IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { image: { edit: true }, context: { window: 32_000 }, output: { modalities: ["image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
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

async function openDrawnHatch(page: Page): Promise<void> {
  await chooseDrawnHatch(await openHatchPopup(page));
}

const rowOf = (page: Page, row: keyof typeof HATCH_ROW_NAMES): ReturnType<Page["locator"]> =>
  page.locator('[data-slot="den-hatch-row"]').filter({ has: page.getByText(HATCH_ROW_NAMES[row], { exact: true }) });

test("the four lines are drafted, edited and kept, and the count of pictures shows before the first is drawn", async ({ corpus, mount, page }) => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan, LOCK_DRAFT_REPLIES);
  const { root, caller } = await hatchRoot(wire);
  await using _root = root;
  const text = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: "summarize", connectionId: text.id });
  await serveHatch(page, corpus, caller);
  await mount<typeof DenStory>(STORY, {});
  await openDrawnHatch(page);

  const drafter = page.getByRole("button", { name: HATCH_DRAFT_ACTION, exact: true });
  await expect(drafter).toBeDisabled();
  // A disabled draft button says what it waits for, and the four lines are single-line inputs.
  await expect(drafter).toHaveAccessibleDescription(HATCH_DRAFT_NEEDS_BRIEF);
  await expect(page.getByRole("textbox", { name: HATCH_LOCK_FIELDS.identity, exact: true })).toHaveJSProperty("localName", "input");
  await page.getByRole("textbox", { name: HATCH_BRIEF_FIELD, exact: true }).fill("a grey blob");
  await expect(drafter).toBeEnabled();
  await expect(drafter).toHaveAccessibleDescription("");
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
  await openDrawnHatch(page);

  await expect(page.getByText(hatchCallsOwed(1 + BUDDY_OWN_SHEET_ROWS.length), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: HATCH_CANONICAL_DRAW, exact: true }).click();
  await expect(page.getByRole("img", { name: HATCH_CANONICAL_ALT, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: HATCH_ROWS_HEADING, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: HATCH_CANONICAL_APPROVE, exact: true }).click();
  await expect(page.getByRole("heading", { name: HATCH_ROWS_HEADING, exact: true })).toBeVisible();
  await expect(page.getByText(hatchCallsOwed(BUDDY_OWN_SHEET_ROWS.length), { exact: true })).toBeVisible();
  expect(wire.generations).toHaveLength(1);
});

test("a failed animation is named and drawn again alone, running left is mirrored, and the packed sheet joins the drawings and hatches the familiar it is picked for", async ({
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
  // The model the familiar hatches on once the sheet is packed: one that makes tool calls.
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: BUILDER_LABEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await serveHatch(page, corpus, caller);
  await mount<typeof DenStory>(STORY, {});
  await openDrawnHatch(page);

  // Every row is drawn but the one a symmetric design mirrors, which costs no picture. The sheet's own Hatch packs it, so
  // it is read inside the run, apart from the popup footer's Hatch.
  const pack = page.locator('[data-slot="den-hatch-rows"]').getByRole("button", { name: HATCH_PACK_ACTION, exact: true });
  await expect(page.getByText(hatchCallsOwed(0), { exact: true })).toBeVisible();
  await expect(pack).toBeDisabled();
  await rowOf(page, MIRRORED_ROW).getByRole("button", { name: HATCH_ROW_MIRROR, exact: true }).click();
  await expect(pack).toBeEnabled();

  await pack.click();
  await expect(page.getByText(HATCH_PACK_REFUSED, { exact: true })).toBeVisible({ timeout: PACK_TIMEOUT_MS });
  await expect(rowOf(page, "waving").getByText(HATCH_ROW_PROBLEMS["background-kept"], { exact: true })).toBeVisible();

  await rowOf(page, "waving").getByRole("button", { name: HATCH_ROW_REDRAW, exact: true }).click();
  await expect(rowOf(page, "waving").getByText(HATCH_ROW_PROBLEMS["background-kept"], { exact: true })).toHaveCount(0);
  expect(wire.edits).toStrictEqual([...DRAWN_ROWS, "waving"]);
  await pack.click();
  await expect(page.getByText(HATCH_PACKED, { exact: true })).toBeVisible({ timeout: PACK_TIMEOUT_MS });
  const drawing = page.getByRole("radio", { name: drawnPetLabel(1), exact: true });
  await expect(drawing).toBeVisible();

  // The packed sheet is one more pick: picked, the familiar hatches wearing it.
  await drawing.click();
  await expect(drawing).toBeChecked();
  await hatchThroughPopup(page, { model: BUILDER_LABEL, opened: true });
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  const [packed] = await caller.buddy.drawnPets();
  expect((await caller.buddy.companion()).pet).toStrictEqual({ pack: BUDDY_OWN_PET_PACK, sheetAssetId: present(packed).sheetAssetId });
});
