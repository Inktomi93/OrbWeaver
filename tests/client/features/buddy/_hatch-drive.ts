// One way a CT drives a hatch (D362): the Den's Hatch only opens the popup, the model is the popup's one required step,
// and everything else — the soul, the grants, the name, the temperament, the pet — folds under More choices. The popup's
// own Hatch sends it, so a case that proves the hatch waits for a model proves the popup's control, never the trigger.

import { expect } from "@orb/testkit/ct-corpus";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_HATCH_ACTION,
  HATCH_CONFIRM_ACTION,
  HATCH_LOOK_DRAWN,
  HATCH_MODEL_LABEL,
  HATCH_MORE_CHOICES_ACTION,
  HATCH_POPUP_TITLE,
} from "#client/features/buddy/lib/buddy-copy.ts";

/** The popup the Den's Hatch opens: the only place a hatch is chosen. */
export function hatchPopup(page: Page): Locator {
  return page.getByRole("dialog", { name: HATCH_POPUP_TITLE, exact: true });
}

/** Press the Den's Hatch and return the popup it opens. */
export async function openHatchPopup(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
  const popup = hatchPopup(page);
  await expect(popup).toBeVisible();
  return popup;
}

/** Open the popup's folded choices, for a case that picks one: a hatch is a surprise until the user asks to choose. */
export async function openHatchChoices(popup: Locator): Promise<void> {
  await popup.getByRole("button", { name: HATCH_MORE_CHOICES_ACTION, exact: true }).click();
}

/** Choose Draw my own, the look that draws the hatch run: its sheet, its rows and the drawings on that panel. */
export async function chooseDrawnHatch(popup: Locator): Promise<void> {
  await popup.getByRole("radio", { name: HATCH_LOOK_DRAWN, exact: true }).click();
}

/** A step a case takes with the form in hand. */
export type HatchStep = (popup: Locator) => Promise<void>;

export interface HatchOptions {
  /** The model the buddy is born with, as the picker names it. */
  readonly model: string;
  /** The case already pressed the Den's Hatch: it owns the control that opened the popup. */
  readonly opened?: boolean;
  /** A folded choice: More choices opens, then the step runs. */
  readonly choices?: HatchStep;
  /** Anything else with the form filled: picking a drawing, arming a frame watcher. */
  readonly before?: HatchStep;
}

/** Fill the hatch form and send it: the popup's Hatch closes it first, so the cocoon plays in the Den. The footer's
 *  Hatch is the one that sends; a drawn sheet's own pack button is called Hatch too and sits in the body. */
export async function hatchThroughPopup(page: Page, { model, opened = false, choices, before }: HatchOptions): Promise<void> {
  const popup = opened ? hatchPopup(page) : await openHatchPopup(page);
  await expect(popup).toBeVisible();
  if (choices !== undefined) {
    await openHatchChoices(popup);
    await choices(popup);
  }
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model }).click();
  if (before !== undefined) {
    await before(popup);
  }
  await popup.locator('[data-slot="dialog-footer"]').getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(popup).toHaveCount(0);
}
