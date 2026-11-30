import { CAP, COLOR_MOTION, DISABLED_ACTIVE, DISABLED_STATE, FOCUS_RING, FOCUS_RING_INSET, GROUND, GROW, SCROLLER_Y, tv } from "#lib";
import type { Tone } from "#tokens";

// The tabs skin (D62 UIP-307) — an UNDERLINE strip, not a segmented pill: the list is a plain row
// with a hairline `--color-border` track along its bottom edge; the active marker is a 2px `--primary`
// bar that slides along that edge. Tabs sit above the indicator via z-(--z-raised).
// `orientation="vertical"` (Base UI mirrors `data-orientation`
// onto every part) is the one CSS branch: root/list flip from a stack to a side-by-side row, and the
// list stacks its tabs in a column. Tabs ride h-(--size-control-sm) (the ≥44px touch floor, §4b axis 3) in the
// default `inline` layout; the `cell` arm trades the fixed height for content height + a min-height
// floor (see the variant's own note). The indicator follows Base UI's geometry on the orientation's axis.
// The track is the plain `border` (the default border width); the bar is the `rule` step of the border-width family.
export const tabsVariants = tv({
  slots: {
    root: "flex flex-col gap-block inline-full data-[orientation=vertical]:flex-row",
    list: [
      "relative inline-flex items-center gap-block border-be border-border inline-fit",
      // Reserve the outward ring at both scroll ends; scroll margin alone cannot extend maximum scroll.
      "data-[orientation=horizontal]:px-tight",
      "data-[orientation=vertical]:flex-col data-[orientation=vertical]:items-stretch",
    ],
    tab: [
      `
        relative z-(--z-raised) inline-flex cursor-pointer items-center justify-center gap-field text-label leading-label font-medium whitespace-nowrap
        text-muted-foreground select-none
      `,
      `${COLOR_MOTION} hover:text-foreground`,
      // The focus ring is per-LAYOUT (see the `layout` variant): a strip tab takes the offset ring every
      // control wears; a rail cell takes the INSET one, because its list can become a scroll box.
      "outline-none",
      "data-active:text-foreground",
      DISABLED_STATE,
      DISABLED_ACTIVE,
      "data-[orientation=vertical]:justify-start",
    ],
    // The sliding underline — a 2px `--primary` bar pinned to the list's bottom edge, positioned from
    // Base UI's runtime --active-tab-left/width vars. rounded-full keeps the short bar's ends soft.
    //
    // The REST box is layout (`left`/`width`) and carries NO transform; the SLIDE is a transform-only
    // FLIP driven from `tabs.tsx` (`glideIndicator` — read its note for why the obvious
    // `translateX()`/`scaleX()` skin is illegal here). So the transition NAMES `transform` and nothing
    // else: it was `transition-all` on left/width until #1069, i.e. a layout animation on every tab
    // switch that the app's own `[anim]` flagger correctly convicted under guide §3.7. `origin-left`
    // pins the FLIP's scale to the bar's leading edge, which is where the left var measures from.
    indicator: [
      `
        absolute inset-s-(--active-tab-left) inset-be-0 z-(--z-raised) origin-left rounded-full bg-primary block-(--border-width-rule)
        inline-(--active-tab-width)
      `,
      // Select the matching physical measurement for the logical start edge.
      "data-[orientation=horizontal]:rtl:inset-s-(--active-tab-right)",
      `
        data-[orientation=vertical]:inset-s-auto data-[orientation=vertical]:inset-e-0 data-[orientation=vertical]:inset-bs-(--active-tab-top)
        data-[orientation=vertical]:inset-be-auto
      `,
      "data-[orientation=vertical]:origin-top data-[orientation=vertical]:block-(--active-tab-height) data-[orientation=vertical]:inline-(--border-width-rule)",
      "transition-[transform] duration-(--motion-base) ease-out-expo",
    ],
    // The panel is FOCUSABLE (Base UI gives it tabindex=0 so a keyboard user can reach its content by
    // Tab), so it needs a real focus ring: the UA's default outline measured 1.10:1 against the panel
    // background — under the 3:1 non-text-contrast law (2026-08-01 side-eye P1). It takes the INSET ring,
    // not the offset FOCUS_RING every control wears: a panel fills its container edge-to-edge (context
    // panels, the rpg HUD), so an outward offset halo paints into — and is clipped by — the
    // scroll parent, i.e. the ring would be invisible exactly where the panel is used. Inset always paints.
    panel: ["text-body leading-body text-foreground inline-full", "outline-none", FOCUS_RING_INSET],
  },
  variants: {
    // THE TAB CELL'S ARRANGEMENT — and, with it, its height rule. `inline` is the strip tab: one row, the
    // fixed `h-(--size-control-sm)` chrome height. `cell` is the rail cell: glyph OVER caption, so the height
    // must FOLLOW the content (`h-auto`) with `min-h-(--size-control-sm)` keeping the ≥44px coarse tap floor.
    //
    // This is a VARIANT and not a call-site `className` for a measured reason (the 2026-08-01 side-eye P0):
    // `h-auto` appended by a caller did NOT beat `h-(--size-control-sm)` — the custom spacing scale was unregistered
    // in tailwind-merge, both classes survived, and STYLESHEET ORDER decided (h-auto loses; `.h-auto` is
    // emitted before `.h-control-sm`). The rail's captions rendered as a 5px sliver. #146 registered the
    // scale, so the mechanism INVERTED: a call-site height now wins the merge outright. That does not undo
    // this ruling, it sharpens it — an unsealed size is now silently overridable by any caller, so the seal
    // is the variant, never a merge accident. A sealed size can only be
    // overridden HERE, the `PictureButton` precedent (F2).
    layout: {
      inline: { tab: `px-block block-(--size-control-sm) data-[orientation=horizontal]:scroll-mx-tight ${FOCUS_RING}` },
      // `min-w-(--size-touch-target)` is the WIDTH half of the same floor the height already carries, and it is
      // sealed here for the same reason (side-eye 2026-08-07 §① P2). The rpg rail put the cells on
      // `grid-auto-columns: max-content` at a coarse pointer and three of six came out 34-43px wide — a
      // 49px-tall cell you cannot reliably hit, with no `::after` hit pseudo to make up the difference the
      // way `Button`'s `glyph-*` arm does. The token is POINTER-CONDITIONAL (44px coarse / 28px fine), so
      // the floor is stated once, in the layer §4b axis 3 puts pointer capability in, and no consumer of
      // this arm can forget it. It is a MIN, so an equal-column rail with room to spare still stretches.
      //
      // AND THE FOCUS RING FORKS WITH THE ARRANGEMENT, for the reason the `panel` slot above already states
      // one component over. A `cell` is a RAIL cell, and a rail that has to fit more cells than its
      // width affords becomes an `overflow-x-auto` box — which forces `overflow-y` to `auto` too (CSS
      // computes a `visible` axis to `auto` when the other axis is not visible), while the list's client box
      // is exactly one cell tall with no padding. `FOCUS_RING`'s offset paints 4px OUTSIDE the
      // cell's border box, i.e. entirely inside the clipped region: MEASURED by a real Tab traversal at 430
      // coarse, the focused cell's computed box-shadow was a non-inset 4px ring with 0px of headroom in a
      // non-`visible` overflow box — a keyboard indicator nobody can see. Paying for it with 4px of rail
      // padding was the other arm and was refused: the 50px rail height is the vertical-budget win that pane
      // was rebuilt for, and it is CT-pinned. The fork lives HERE rather than as an override appended to the
      // base, so each arm composes exactly one homed `lib/focus-ring.ts` fragment and neither has to
      // neutralise the other's offset.
      // A cell in a rail of view switches (the context pane's state rail): glyph over caption at content height,
      // the focus ring INSIDE the cell (a rail that scrolls clips an offset ring), the selected cell's tint
      // and a bar on its bottom edge, the seam with the view it selects. The bar stands down where the rail folds
      // into rows (a fine pointer under the `@cq-20` step, `fold`), because there a first-row cell's bottom edge is
      // the seam above row two. At a coarse pointer the cell takes the large control floor.
      cell: {
        tab: [
          `flex-col gap-0 p-field block-auto min-block-(--size-control-sm) min-inline-(--size-touch-target) ${FOCUS_RING_INSET}`,
          "border-be-rule border-transparent data-active:border-tone-solid data-active:bg-tone-tint data-active:text-tone-text-on-tint",
          "pointer-coarse:min-block-(--size-control-lg) pointer-fine:@max-cq-20:data-active:border-transparent",
        ],
      },
    },
    // A cell in a rail that does not hold the current view steps its resting ink quieter; the active rail keeps the base.
    // The step is element opacity, so it stands down wherever the cell paints more than ink: a hovered, focused or active cell.
    quiet: { true: { tab: "not-hover:not-focus-visible:not-data-active:opacity-quiet" }, false: {} },
    // A pixel tab's frame (styles/primitives.css, `[data-pixel-shape="tab"]`) is its border and fill, so the strip's
    // own underline, tint and height give way; the frame's slice is its inset. The current tab's frame is its tone's tint, so
    // its label is the ink the tone sets for that tint. The frame steps between its fills, so the ink steps with it: no
    // color transition, which is also off the compositor.
    skin: {
      plain: {},
      pixel: {
        tab: "rounded-none border-0 bg-transparent p-0 transition-none block-auto data-active:border-0 data-active:bg-transparent data-active:text-tone-text-on-tint",
      },
    },
    // The column takes its parent's whole block extent, and the list its whole box: a rail that fills the pane it is docked in.
    fill: { true: { root: "block-full", list: "block-full inline-full" }, false: {} },
    // A column with no seam of its own: each slot pays its own padding.
    flush: { true: { root: "gap-0" }, false: {} },
    // The list's own bottom hairline, or none when the list sits in a band that already draws the edge.
    listRule: { none: { list: "border-be-0" } },
    // A rail of exactly six cells folds into rows of three under the `@cq-20` step at a fine pointer, so no caption
    // clips; a phone keeps one row and scrolls.
    fold: { true: { list: "pointer-fine:@max-cq-20:grid-flow-row pointer-fine:@max-cq-20:grid-cols-3" }, false: {} },
    // A tab column topped by the accent rule: the context pane's bracket, which says the pane belongs to the view.
    topRule: { primary: { root: "border-bs-rule border-tone-edge" } },
    panelGround: {
      none: {},
      sidebar: { panel: GROUND.sidebar },
    },
  },
  defaultVariants: { layout: "inline", skin: "plain" },
});

/** The D336 tone the active cell and the top rule paint. */
export const TABS_ACCENT_TONE = "primary" satisfies Tone;

export const tabsListBoxVariants = tv({
  variants: {
    // How the list lays its tabs: `fit` the tabs' own width up to the pane, `cells` an equal track per tab, `strip` one line that scrolls inside the row
    // inset, `free` the tabs' own width with no cap, for a caller whose own wrapper is the scroll box.
    //
    // `fit` is the default because a `fit-content` list of nowrap tabs measures its whole content, so a pane narrower than the tabs (enlarged text on a
    // phone) was widened by the list instead of clipping it. The cap makes the list the scroll box. A scroll box clips its block axis too, and the tab's
    // offset ring paints outside the tab, so the list pays the ring's headroom as block padding: the tab, not the list's edge, stays where the eye puts it.
    //
    // THE READABLE-CAPTION FLOOR, ON EVERY RAIL. In `minmax(max-content, 1fr)` the `1fr` keeps the cells equal columns filling the rail whenever there is
    // slack (the owner ruling against "bitsy buttons bunched left"), and the `max-content` refuses to shrink a cell below its whole caption, so the tracks
    // overflow and scroll: degrade to a scroll, never into an ellipsis. Not gated on the cell count: at the narrowest pane even four equal cells clip a caption.
    track: {
      fit: `${CAP.fit} data-[orientation=horizontal]:overflow-x-auto data-[orientation=horizontal]:py-tight`,
      free: "",
      cells: "grid auto-cols-[minmax(max-content,1fr)] grid-flow-col gap-tight overflow-x-auto",
      strip: `${CAP.fit} flex-nowrap overflow-x-auto px-row`,
    },
  },
  defaultVariants: { track: "fit" },
});

export const tabsPanelBoxVariants = tv({
  variants: {
    grow: { initial: GROW.initial },
    scroll: { y: SCROLLER_Y },
    inset: { row: "p-row" },
  },
});
