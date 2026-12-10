import { FOCUS_RING_INSET, MAX_HEIGHT, tv } from "#lib";

// The log-viewer skin (ui-package-design §6.1 item 12 — a read-only monospace panel; NOT the
// code-editor seal). `level` tints a line's text; its glyph inherits the same color via
// `currentColor` (the arc-meter precedent, charts/meter/variants.ts `fill: "text-destructive"`) —
// a solo `text-*` tint on the plain card background is the established pattern (field's `error`
// slot), no bg/foreground pairing needed for body text (that pairing rule is for filled SURFACES:
// diff segments, badges).
//
// A line that names its speaker takes the `spoken` arm: time, speaker and text sit in columns, and in a narrow log
// (the root is the `log-viewer` container) the time leaves and the speaker stacks over its text, as a phone console
// reads. A line with no speaker keeps the plain row, so every log without speakers renders as it always did.
export const logViewerVariants = tv({
  slots: {
    root: "@container/log-viewer flex flex-col overflow-hidden font-mono text-code leading-label-relaxed tone-host-card",
    toolbar: "flex shrink-0 items-center justify-end gap-field border-be border-border p-field",
    // The manual-copy field fills the body's place and never outgrows the root's own height.
    // `w-auto` over the field box's `w-full`, so the margin stays inside the root instead of adding to it.
    fallback: "m-field flex-1 basis-0 inline-auto max-inline-none min-block-0",
    // tabIndex=0 (WCAG 2.1.1 keyboard-scrollable) needs a visible focus ring; `ring-inset` keeps it
    // inside the root's own `overflow-hidden` boundary instead of getting clipped.
    scroll: `relative flex-1 overflow-y-auto overscroll-contain p-block outline-none ${FOCUS_RING_INSET}`,
    line: "flex items-start gap-field wrap-break-word whitespace-pre-wrap text-foreground",
    glyph: "shrink-0",
    // `min-w-0` lets the flex item shrink below its longest word so `break-words` can split an over-long token
    // while ordinary words wrap whole.
    text: "min-inline-0",
    at: "shrink-0 @max-cq-28/log-viewer:hidden",
    speaker: "shrink-0 truncate font-medium inline-(--size-log-speaker) @max-cq-28/log-viewer:inline-auto",
    // The fold control sits on its own line under the folded output, at the text's inline start.
    fold: "flex pbs-tight",
  },
  variants: {
    level: {
      info: { line: "text-muted-foreground" },
      warn: { line: "text-warning" },
      error: { line: "text-destructive" },
    },
    // One entry per line, past the box's edge by scrolling sideways, for entries that are read as columns of facts.
    nowrap: {
      true: { line: "wrap-normal whitespace-pre inline-max min-inline-full", scroll: "overflow-x-auto" },
      false: {},
    },
    spoken: {
      true: { line: "@max-cq-28/log-viewer:flex-col @max-cq-28/log-viewer:gap-0", text: "flex-1" },
      false: {},
    },
  },
  defaultVariants: { spoken: false, nowrap: false },
});

export const logViewerBoxVariants = tv({
  variants: {
    maxHeight: MAX_HEIGHT,
    // `none` is a log that sits inside a framed panel: the panel is its one frame, and a second box would nest one.
    frame: { box: "rounded-control border border-border bg-card", none: "" },
    // A log that fills its column: it takes the height the column leaves and scrolls inside it, never the page.
    fill: { true: "flex-1 min-block-0", false: "" },
  },
  defaultVariants: { frame: "box" },
});
