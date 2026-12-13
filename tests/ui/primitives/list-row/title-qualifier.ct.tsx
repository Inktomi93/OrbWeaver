// The title line keeps its reading order (name, qualifier, markers) at every width. Beside the name when they fit; a qualifier too long
// for even an empty name takes the next line and wraps there whole, starting on its first word, and the markers follow it. Nothing
// leaves the row, and two rows told apart only by their qualifier stay apart.
import { resolvedLength, LAYOUT_SUBPIXEL_PX as SUBPIXEL, setRootFontScale } from "@orb/testkit/browser/spec";
import { channelName } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import { TOKENS } from "@orb/ui/tokens";
import type { Locator } from "@playwright/test";
import type { MetaSlotStory, NameFitStory, QualifierPairStory, TitleQualifierStory, WrappedStampStory } from "./_title-qualifier-stories.tsx";

const STORY = "tests/ui/primitives/list-row/_title-qualifier-stories/TitleQualifierStory";
const PAIR_STORY = "tests/ui/primitives/list-row/_title-qualifier-stories/QualifierPairStory";
const NAME_FIT_STORY = "tests/ui/primitives/list-row/_title-qualifier-stories/NameFitStory";
const META_SLOT_STORY = "tests/ui/primitives/list-row/_title-qualifier-stories/MetaSlotStory";
const WRAPPED_STAMP_STORY = "tests/ui/primitives/list-row/_title-qualifier-stories/WrappedStampStory";
const WIDTH = 373;
const PHONE_WIDTH = 390;
const NARROW_PHONE_WIDTH = 320;
const TEXT_200 = 2;

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

interface Line {
  readonly root: Box;
  readonly title: Box;
  readonly qualifier: Box;
  readonly separator: Box;
  readonly markers: Box;
  readonly qualifierCut: boolean;
}

function line(row: Locator): Promise<Line> {
  return row.evaluate((root) => {
    const part = (slot: string): HTMLElement => {
      const found = root.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
      if (found === null) {
        throw new Error(`list row has no ${slot}`);
      }
      return found;
    };
    const box = (element: Element): Box => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const qualifier = part("list-row-title-qualifier");
    return {
      root: box(root),
      title: box(part("list-row-title")),
      qualifier: box(qualifier),
      separator: box(part("list-row-title-separator")),
      markers: box(part("list-row-markers")),
      qualifierCut: qualifier.scrollWidth > qualifier.clientWidth,
    };
  });
}

test("a qualifier that fits sits beside the name with the markers after it, and its dot shows a field step after the name and a row step before it", async ({
  mount,
  page,
}) => {
  const component = await mount<typeof TitleQualifierStory>(STORY, { width: WIDTH });
  const first = component.locator('[data-slot="list-row-root"]').nth(0);
  const short = await line(first);
  const [field, row] = await Promise.all([
    resolvedLength(page, `var(${TOKENS["spacing.field"].cssVar})`, first),
    resolvedLength(page, `var(${TOKENS["spacing.row"].cssVar})`, first),
  ]);
  expect(await first.locator('[data-slot="list-row-title-separator"]').evaluate((dot) => getComputedStyle(dot).visibility)).toBe("visible");
  expect(Math.abs(short.separator.left - short.title.right - field)).toBeLessThanOrEqual(SUBPIXEL);
  expect(Math.abs(short.qualifier.left - short.separator.right - row)).toBeLessThanOrEqual(SUBPIXEL);
  expect(short.qualifier.top).toBeLessThan(short.title.bottom);
  expect(short.markers.top).toBeLessThan(short.title.bottom);
  expect(short.markers.left).toBeGreaterThanOrEqual(short.qualifier.right - SUBPIXEL);
  expect(short.qualifierCut).toBe(false);
});

test("a qualifier too long for the name's line takes the next line and wraps there whole, with the markers after it inside the row", async ({ mount }) => {
  const component = await mount<typeof TitleQualifierStory>(STORY, { width: WIDTH });
  const second = component.locator('[data-slot="list-row-root"]').nth(1);
  const long = await line(second);
  // The dot left on the name's line hides, so no lone dot hangs there.
  await expect(second.locator('[data-slot="list-row-title-separator"]')).toHaveCSS("visibility", "hidden");
  expect(long.qualifier.top).toBeGreaterThanOrEqual(long.title.bottom - SUBPIXEL);
  // The separator stays at the end of the name's line, so the wrapped qualifier opens on its first word.
  expect(long.separator.top).toBeLessThan(long.title.bottom);
  expect(long.qualifier.top).toBeGreaterThanOrEqual(long.separator.bottom - SUBPIXEL);
  expect(long.qualifierCut).toBe(false);
  expect(long.title.right).toBeGreaterThan(long.title.left);
  expect(long.markers.top).toBeGreaterThanOrEqual(long.qualifier.bottom - SUBPIXEL);
  for (const part of [long.qualifier, long.markers]) {
    expect(part.right).toBeLessThanOrEqual(long.root.right + SUBPIXEL);
  }
});

interface NameFit {
  readonly rowHeight: number;
  readonly titleWidth: number;
  readonly titleCut: boolean;
  readonly titleNatural: number;
  readonly titleBottom: number;
  readonly lineWidth: number;
  readonly qualifierTop: number;
  readonly qualifierWidth: number;
  readonly qualifierRight: number;
  readonly qualifierCut: boolean;
  readonly rowRight: number;
}

/** What one row of the name-fit story shows; a row with no qualifier reports zeros for the qualifier. */
function nameFit(row: Locator): Promise<NameFit> {
  return row.evaluate((root) => {
    const title = root.querySelector<HTMLElement>('[data-slot="list-row-title"]');
    const qualifier = root.querySelector<HTMLElement>('[data-slot="list-row-title-qualifier"]');
    if (title === null) {
      throw new Error("list row has no title");
    }
    const box = title.getBoundingClientRect();
    const own = qualifier?.getBoundingClientRect();
    const rowBox = root.getBoundingClientRect();
    // The name's own text width, whatever width the title box was given.
    const text = document.createRange();
    text.selectNodeContents(title);
    return {
      rowHeight: rowBox.height,
      titleWidth: box.width,
      titleCut: title.scrollWidth > title.clientWidth,
      titleNatural: text.getBoundingClientRect().width,
      titleBottom: box.bottom,
      lineWidth: title.parentElement?.getBoundingClientRect().width ?? 0,
      qualifierTop: own?.top ?? 0,
      qualifierWidth: own?.width ?? 0,
      qualifierRight: own?.right ?? 0,
      qualifierCut: qualifier === null ? false : qualifier.scrollWidth > qualifier.clientWidth,
      rowRight: rowBox.right,
    };
  });
}

// A docked list pane, where the title floor and the qualifier together outgrow the line, and a phone's full-width list, where they do not.
const PANES = [
  { pane: "a docked list pane", width: 280, floorOutgrowsLine: true },
  { pane: "a phone", width: PHONE_WIDTH, floorOutgrowsLine: false },
] as const;

for (const { pane, width, floorOutgrowsLine } of PANES) {
  test(`at ${pane}, a short name shares its line with the qualifier, and a long one truncates with the qualifier whole`, async ({ mount, page }) => {
    const component = await mount<typeof NameFitStory>(NAME_FIT_STORY, { width });
    const rows = component.locator('[data-slot="list-row-root"]');
    const short = await nameFit(rows.nth(0));
    const long = await nameFit(rows.nth(1));
    const bare = await nameFit(rows.nth(2));
    const floor = await resolvedLength(page, `var(${TOKENS["width.title-floor"].cssVar})`, rows.first());
    // The premise: the short name is narrower than the floor, and beside the qualifier the floor either outgrows the line or does not.
    expect(floor).toBeGreaterThan(short.titleNatural);
    expect(floor + short.qualifierWidth > short.lineWidth).toBe(floorOutgrowsLine);
    // The name is whole beside its qualifier, and the row is as tall as the same name with no qualifier.
    expect(short.titleCut).toBe(false);
    expect(short.qualifierTop).toBeLessThan(short.titleBottom);
    expect(short.rowHeight).toBeCloseTo(bare.rowHeight, 0);
    // The long name truncates, keeps at least the floor, and the qualifier is whole inside the row.
    expect(long.titleCut).toBe(true);
    expect(long.titleWidth).toBeGreaterThanOrEqual(floor - SUBPIXEL);
    expect(long.qualifierCut).toBe(false);
    expect(long.qualifierRight).toBeLessThanOrEqual(long.rowRight + SUBPIXEL);
  });
}

test("two rows told apart only by their qualifier stay apart at 200% text on a phone", async ({ mount, page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: 844 });
  const component = await mount<typeof QualifierPairStory>(PAIR_STORY, { width: PHONE_WIDTH });
  await setRootFontScale(page, channelName("fontScale"), TEXT_200);
  const qualifiers = component.locator('[data-slot="list-row-title-qualifier"]');
  await expect(qualifiers).toHaveCount(2);
  const shown = await qualifiers.evaluateAll((nodes) =>
    nodes.map((node) => {
      const own = node.getBoundingClientRect();
      const row = node.closest('[data-slot="list-row-root"]')?.getBoundingClientRect();
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      return {
        text: node.textContent,
        whole: node.scrollWidth <= node.clientWidth && row !== undefined && own.right <= row.right + 1,
        lines: Math.round(own.height / lineHeight),
      };
    }),
  );
  // Each stamp wraps onto the lines it needs and is painted whole, so the minute that differs is on screen.
  expect(nonEmpty(shown).filter((qualifier) => !qualifier.whole)).toEqual([]);
  expect(shown.some((qualifier) => qualifier.lines > 1)).toBe(true);
  expect(new Set(shown.map((qualifier) => qualifier.text)).size).toBe(2);
});

test("every row's trailing datum ends at one edge with no dot before it, and a datum that tells rows apart joins their name", async ({ mount }) => {
  const component = await mount<typeof MetaSlotStory>(META_SLOT_STORY, { width: WIDTH });
  await expect(component.getByRole("button")).toHaveCount(5);
  const ends = await component.locator('[data-slot="list-row-meta"]').evaluateAll((data) => data.map((datum) => datum.getBoundingClientRect().right));
  expect(ends).toHaveLength(5);
  const first = ends[0] ?? Number.NaN;
  for (const [index, end] of ends.entries()) {
    expect(Math.abs(end - first), `row ${String(index + 1)}'s datum ends at the shared edge`).toBeLessThanOrEqual(SUBPIXEL);
  }
  await expect(component.locator('[data-slot="list-row-title-separator"]')).toHaveCount(0);
  await expect(component.getByRole("button", { name: "Chat with Eleni · 2h", exact: true })).toHaveCount(1);
  await expect(component.getByRole("button", { name: "Chat with Eleni · 3w", exact: true })).toHaveCount(1);
  // The positive control: a datum that tells no rows apart stays out of the name.
  await expect(component.getByRole("button", { name: "Aveline", exact: true })).toHaveCount(1);
});

test("every line of a stamp that wraps ends at the stamp's end edge", async ({ mount, page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: 844 });
  const component = await mount<typeof WrappedStampStory>(WRAPPED_STAMP_STORY, { width: NARROW_PHONE_WIDTH });
  await setRootFontScale(page, channelName("fontScale"), TEXT_200);
  const meta = component.locator('[data-slot="list-row-meta"]');
  const lines = await meta.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rights = new Map<number, number>();
    for (const rect of range.getClientRects()) {
      rights.set(Math.round(rect.top), Math.max(rights.get(Math.round(rect.top)) ?? Number.NEGATIVE_INFINITY, rect.right));
    }
    return { edge: node.getBoundingClientRect().right, rights: [...rights.values()] };
  });
  // The positive control: the stamp did wrap, so there is a line to misplace.
  expect(lines.rights.length).toBeGreaterThan(1);
  for (const [index, right] of lines.rights.entries()) {
    expect(Math.abs(right - lines.edge), `line ${String(index + 1)} of the stamp ends at the stamp's end edge`).toBeLessThanOrEqual(SUBPIXEL);
  }
});
