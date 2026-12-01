// The shell's doors, as a spec walks them. ONE rail landmark serves both regimes (`nav[aria-label="Primary"]` is the
// desktop icon column and the phone tab bar alike), but a phone bar holds four tabs and folds every other section into
// the You sheet — so reaching a section from a spec is "the tab, else the sheet", never a desktop-only click.
//
// A section's entry is named for what it does, and the buddy's carries its live state (`Den: familiar working`), so the
// caller passes the name pattern the entry is read by rather than a bare label.

import type { Locator, Page } from "@playwright/test";
import { PRIMARY_NAV_NAME, YOU_TAB_LABEL } from "#client/lib/rail-names.ts";

/** The shell's one navigation landmark: the desktop rail and the phone tab bar are the same node. */
function railOf(page: Page): Locator {
  return page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true });
}

/** Open the section whose rail entry is named `name`, through the bar or, on a phone, the You sheet. */
export async function openRailSection(page: Page, name: string | RegExp): Promise<void> {
  const rail = railOf(page);
  const direct = rail.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) {
    await direct.click();
    return;
  }
  await rail.getByRole("button", { name: YOU_TAB_LABEL, exact: true }).click();
  // The sheet is a real modal over the shell; its rows route and close it.
  await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
}
