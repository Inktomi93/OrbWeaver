// The corner close of a dialog: where it sits in the popup, what it leaves the title, and that it closes.
import { resolvedLength } from "@orb/testkit/browser/spec";
import { expect, test } from "@orb/testkit/ct-corpus";
import { TOKENS } from "@orb/ui/tokens";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import type { FormDialogCloseStory } from "./_form-dialog-stories.tsx";

test.use({ viewport: { width: 1024, height: 768 } });

test("the close sits one field step in from the popup's corner, the title clears it, and a click closes", async ({ mount, page }) => {
  await mount<typeof FormDialogCloseStory>("tests/client/components/_form-dialog-stories/FormDialogCloseStory", {});
  const dialog = page.getByRole("dialog", { name: "Closable form", exact: true });
  await expect(dialog).toBeVisible();
  // The popup scales in, and a box read mid-animation is the wrong size.
  await dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const close = dialog.getByRole("button", { name: DIALOG_VERBS.close, exact: true });
  const [popup, button, title] = await Promise.all([dialog.boundingBox(), close.boundingBox(), dialog.getByRole("heading").boundingBox()]);
  const field = await resolvedLength(page, `var(${TOKENS["spacing.field"].cssVar})`, dialog);
  const edge = await resolvedLength(page, `var(${TOKENS["border-width.control"].cssVar})`, dialog);
  const control = await resolvedLength(page, `var(${TOKENS["size.control-md"].cssVar})`, dialog);
  if (popup === null || button === null || title === null) {
    throw new Error("The dialog's parts have no box");
  }
  expect(button.y - popup.y).toBeCloseTo(field + edge, 0);
  expect(popup.x + popup.width - button.x - button.width).toBeCloseTo(field + edge, 0);
  expect(button.width).toBeCloseTo(control, 0);
  expect(button.height).toBeCloseTo(control, 0);
  expect(title.width).toBeGreaterThan(0);
  await close.click();
  await expect(dialog).toHaveCount(0);
});

const LONG_TITLE = "A connection title long enough that it cannot fit on one line beside the corner close button";
const SCREENS = [
  { name: "a desktop", viewport: { width: 1024, height: 768 }, touch: false },
  { name: "a phone", viewport: { width: 390, height: 844 }, touch: true },
  { name: "a landscape phone", viewport: { width: 844, height: 390 }, touch: true },
] as const;

for (const { name, viewport, touch } of SCREENS) {
  test.describe(name, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });

    test("a long title's text stops before the corner close, so its ellipsis never runs under the button", async ({ mount, page }) => {
      await mount<typeof FormDialogCloseStory>("tests/client/components/_form-dialog-stories/FormDialogCloseStory", { title: LONG_TITLE });
      const dialog = page.getByRole("dialog", { name: LONG_TITLE, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
      const button = await dialog.getByRole("button", { name: DIALOG_VERBS.close, exact: true }).boundingBox();
      // The heading's content edge is where its text, or the ellipsis that ends it, can reach.
      const heading = await dialog.getByRole("heading").evaluate((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { right: box.right - Number.parseFloat(style.paddingRight), bottom: box.bottom - Number.parseFloat(style.paddingBottom), top: box.top };
      });
      if (button === null) {
        throw new Error("The dialog's close button has no box");
      }
      // The text clears the button sideways, or sits wholly below it.
      const clearance = heading.top >= button.y + button.height ? Number.POSITIVE_INFINITY : button.x - heading.right;
      expect(clearance).toBeGreaterThanOrEqual(0);
    });
  });
}
