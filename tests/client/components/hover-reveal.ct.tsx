// @subject packages/ui/src/lib/hover-reveal.ts

import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import type { HoverRevealStory } from "./_hover-reveal-stories.tsx";

const STORY = "tests/client/components/_hover-reveal-stories/HoverRevealStory";
// The text each fragment-wearing child of the story renders.
const LABELS = { hidden: "hidden", inert: "inert", uiRow: "ui row", uiPin: "ui pin", uiFocus: "ui focus", uiSetting: "ui setting" } as const;
// The focusable control inside the row, the one a tap or a key focuses.
const ROW_CONTROL = "row control";
// The control before the row, the keyboard's way back into it.
const BEFORE_ROW = "before row";
// The focusable control inside the named setting row.
const SETTING_CONTROL = "setting control";

// Runs in the browser, so it closes over nothing: the media conditions that gate each rule of a carried class.
function carriedMediaConditions(classes: readonly string[]): string[] {
  const selectors = classes.map((name) => `.${CSS.escape(name)}`);
  const conditions: string[] = [];
  const pending = [...document.styleSheets].map((sheet) => sheet.cssRules);
  for (let rules = pending.shift(); rules !== undefined; rules = pending.shift()) {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.parentRule instanceof CSSMediaRule && selectors.some((selector) => rule.selectorText.startsWith(selector))) {
        conditions.push(rule.parentRule.conditionText);
      } else if (rule instanceof CSSGroupingRule) {
        pending.push(rule.cssRules);
      }
    }
  }
  return conditions;
}

test("a hover reveal is gated by hover capability alone, never by pointer size", async ({ mount, page }) => {
  await mount<typeof HoverRevealStory>(STORY, {});
  const carried = await Promise.all(Object.values(LABELS).map((label) => page.getByText(label, { exact: true }).evaluate((el) => [...el.classList])));
  const conditions = await page.evaluate(carriedMediaConditions, carried.flat());
  expect(conditions.length).toBeGreaterThan(0);
  expect(nonEmpty(conditions).filter((condition) => condition.includes("pointer"))).toEqual([]);
  expect(nonEmpty(conditions).every((condition) => condition.includes("hover"))).toBe(true);
});

test("a mouse hides the clusters at rest and reveals them on the row's hover", async ({ mount, page }) => {
  await mount<typeof HoverRevealStory>(STORY, {});
  await page.mouse.move(600, 600);
  await expect(page.getByText(LABELS.hidden, { exact: true })).toHaveCSS("pointer-events", "none");
  await expect(page.getByText(LABELS.inert, { exact: true })).toHaveCSS("pointer-events", "none");
  await expect(page.getByText(LABELS.uiRow, { exact: true })).toHaveCSS("opacity", "0");
  await expect(page.getByText(LABELS.uiPin, { exact: true })).toHaveCSS("opacity", "0");
  await expect(page.getByText(LABELS.uiFocus, { exact: true })).toHaveCSS("opacity", "0");
  await expect(page.getByText(LABELS.uiSetting, { exact: true })).toHaveCSS("opacity", "0");
  await page.getByText(LABELS.uiRow, { exact: true }).hover();
  await expect(page.getByText(LABELS.uiRow, { exact: true })).toHaveCSS("opacity", "1");
  await expect(page.getByText(LABELS.uiPin, { exact: true })).toHaveCSS("opacity", "0.6");
  await expect(page.getByText(LABELS.uiFocus, { exact: true })).toHaveCSS("opacity", "1");
  await expect(page.getByText(LABELS.inert, { exact: true })).toHaveCSS("pointer-events", "auto");
});

test("a mouse press into a setting row leaves its actions hidden, and the keyboard reveals them", async ({ mount, page }) => {
  await mount<typeof HoverRevealStory>(STORY, {});
  const control = page.getByRole("button", { name: SETTING_CONTROL, exact: true });
  const arm = page.getByText(LABELS.uiSetting, { exact: true });
  await control.click();
  await expect(control).toBeFocused();
  await page.mouse.move(600, 600);
  // Read once the reveal's own transition has run, or the rest value of a fade still on its way up passes.
  await expect.poll(() => arm.evaluate((element) => (element.getAnimations().length > 0 ? "moving" : getComputedStyle(element).opacity))).toBe("0");
  // Out of the setting row to the row control before it, then back in by the keyboard.
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: ROW_CONTROL, exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(control).toBeFocused();
  await expect(arm).toHaveCSS("opacity", "1");
});

test.describe("a touch device that cannot hover", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("keeps every cluster revealed and live", async ({ mount, page }) => {
    await mount<typeof HoverRevealStory>(STORY, {});
    await expect(page.getByText(LABELS.hidden, { exact: true })).toHaveCSS("opacity", "1");
    await expect(page.getByText(LABELS.hidden, { exact: true })).toHaveCSS("pointer-events", "auto");
    await expect(page.getByText(LABELS.inert, { exact: true })).toHaveCSS("pointer-events", "auto");
    await expect(page.getByText(LABELS.uiRow, { exact: true })).toHaveCSS("opacity", "1");
    await expect(page.getByText(LABELS.uiPin, { exact: true })).toHaveCSS("opacity", "0.4");
    await expect(page.getByText(LABELS.uiSetting, { exact: true })).toHaveCSS("opacity", "1");
  });

  test("keeps the focus arm hidden and inert when a tap focuses a control in the row, and reveals it to the keyboard", async ({ mount, page }) => {
    await mount<typeof HoverRevealStory>(STORY, {});
    const control = page.getByRole("button", { name: ROW_CONTROL, exact: true });
    const arm = page.getByText(LABELS.uiFocus, { exact: true });
    await control.tap();
    await expect(control).toBeFocused();
    await expect(arm).toHaveCSS("opacity", "0");
    await expect(arm).toHaveCSS("pointer-events", "none");
    // Out of the row to the control before it, then back in by the keyboard.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: BEFORE_ROW, exact: true })).toBeFocused();
    await expect(arm).toHaveCSS("opacity", "0");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(arm).toHaveCSS("opacity", "1");
    await expect(arm).toHaveCSS("pointer-events", "auto");
  });
});
