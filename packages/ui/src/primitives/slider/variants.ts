import {
  CAPTION,
  DISABLED_DIM,
  DISABLED_MARK,
  DISABLED_POINTER,
  DISABLED_SELECTION,
  FIELD_LABEL,
  FIELD_STACK,
  FOCUS_RING_HAS,
  TOUCH_TARGET_PSEUDO,
  tv,
} from "#lib";
import type { Tone } from "#tokens";

// The slider skin. The control row is h-(--size-control-sm) so the drag surface meets the ≥44px touch
// floor (§4b axis 3); the visible track stays h-field. Base UI positions Indicator/Thumb inline.
// The header row carries the optional Label + Value readout above the control. The Indicator lives INSIDE
// the track (it is the fill, and wants the rail's clip); the thumbs are the track's SIBLINGS.
export const sliderVariants = tv({
  slots: {
    root: `${FIELD_STACK} inline-full ${DISABLED_POINTER}`,
    header: "flex items-baseline justify-between gap-row inline-full",
    label: `${FIELD_LABEL} ${DISABLED_DIM}`,
    value: `${CAPTION} tabular-nums`,
    // `relative` is LOAD-BEARING, not decoration: the thumbs are siblings of the track (slider.tsx —
    // inside the CLIPPING track they rendered as 6px slivers), and Base UI positions each thumb
    // `position:absolute` against its nearest positioned ancestor. The Control's content box is the
    // track's box, so the thumb lands where it always did — now unclipped.
    // THE CONTROL IS INSET BY HALF A THUMB ON BOTH SIDES (side-eye 2026-08-22 P2-8). Base UI centres a
    // thumb ON its value position, so at `min` and `max` the knob hangs half its width outside this box.
    // Measured at a 430px coarse viewport: the max thumb ran 406→430 and the min thumb 0→24 — flush with
    // the screen edge, its grabbable half on the OS edge-swipe bezel. `mx-(--size-slider-inset)` is exactly that
    // half (`--size-slider-inset`), and the `w-full` is GONE with it: the Control is a stretch item of
    // the column-flex root, so `width:auto` fills the row MINUS the margins, where `w-full` + margins
    // would overflow. Percentages resolve against this box, so both extremes move inboard together and
    // the rail simply shortens by one thumb width.
    control: "relative mx-(--size-slider-inset) flex touch-none items-center select-none block-(--size-control-sm)",
    // Base UI sets data-invalid on Track (and Control/Thumb) when wrapped in an invalid <Field>
    // (FieldRootState) — the track fill is the visible surface, so it carries the destructive skin.
    // A disabled slider never dims: its rail takes the muted fill, and the `tone` arms move the range and the knob to the muted ink.
    track: ["relative grow overflow-hidden rounded-full bg-input block-field inline-full data-invalid:bg-tone-tint-active", DISABLED_SELECTION],
    indicator: "rounded-full data-invalid:bg-destructive",
    // The named stops under the rail share the Control's half-thumb inset, so a stop's percentage lands under the
    // thumb at that value. Each stop is a zero-width box at its position whose word overflows it centred, so the
    // word sits under the value with no resting transform; the end stops keep their word inside the rail. The column gap
    // is the least room two words keep between them: an inner word that would come closer hides (`data-hidden`).
    marks: `relative mx-(--size-slider-inset) gap-x-field block-(--leading-label) ${CAPTION}`,
    mark: "absolute flex justify-center whitespace-nowrap inline-0 data-hidden:invisible data-[edge=end]:justify-end data-[edge=start]:justify-start",
    thumb: [
      // Base UI's Thumb is a decorative div wrapping the real (visually-clipped) native range input and
      // stamps its focus state as `data-focused` — but ONLY when wrapped in a Field.Root (else setFocused
      // is a no-op, so `:focus-visible`/`data-focused` on the thumb never matches for a bare Slider). Key
      // the ring off the nested input's own focus-visible via :has() so EVERY slider rings on keyboard
      // focus (WCAG 2.4.7), Field-wrapped or not (focus-ring.ts _HAS is exactly this shape).
      "rounded-full border border-border block-(--size-slider-thumb) inline-(--size-slider-thumb)",
      // The 24px knob is below the coarse floor, so its hit area is lifted to the touch-target square without changing the box.
      TOUCH_TARGET_PSEUDO,
      // THE KNOB'S CENTERING IS LAYOUT, NOT A RESTING TRANSFORM (design-audit `off-grid-transform`
      // P3 on settings:chat-behavior --mobile). Base UI positions each thumb with an INLINE
      // `inset-inline-start: <pct>%; top: 50%; translate: -50% -50%` (slider/thumb/SliderThumb.js) — a
      // transform that is live at REST, which docs/law/integer-line-boxes.md §9 Law 2 refuses: a transformed box is
      // composited from its own raster at whatever sub-pixel offset it resolves to, instead of being
      // snapped by the paint. The rule's own prescribed repair is "express rest geometry as layout
      // instead", and that is exactly this: the SAME half-a-thumb, spent as margin.
      //
      // MECHANISM CORRECTION, recorded rather than silently followed: proposed quantizing the
      // translate with `--dimension-device-pixel` (the family). That cannot be the fix — `-50%` of a
      // 24px knob IS 12px, an integer at every DPR, so the −0.078 device-px landing the audit measured is
      // the vendor's PERCENTAGE inset resolving against a fractional control width, which no round() on
      // the translate can reach. Taking the transform out is the fix that holds: the box lands in the same
      // place, and the browser snaps a laid-out edge where it resamples a transformed raster.
      //
      // `-ms-(--size-slider-inset)` IS the half-thumb, not a second number: `--size-slider-inset` is defined as
      // half of `--size-slider-thumb` (the Control's own `mx-(--size-slider-inset)` above rides the same fact),
      // and margin-inline-START is direction-correct — under RTL the inline start edge is the right one and
      // a negative start margin shifts the box the way Base UI's mirrored `translate: 50%` did. The block
      // axis is physical `-mt` because `orientation` is narrowed OUT of this seal (slider.tsx), so the
      // vendor's cross offset is always `top: 50%`.
      // eslint-disable-next-line better-tailwindcss/no-restricted-classes -- the `!` beats Base UI's inline `translate` on the thumb, which no variant can
      "-ms-(--size-slider-inset) -mbs-(--size-slider-inset) translate-none!",
      // Base UI's range input is `position: fixed; width: 100%`. Under a size container a fixed box is positioned against that
      // container, so the input, 100% of the pane wide and set at the thumb, ends a pane's width past the thumb and widens the
      // pane's scroll. Layout containment makes the thumb the box the input is fixed to, so it stays the thumb's own size.
      "contain-layout",
      "transition-shadow duration-(--motion-fast) ease-out-expo",
      "outline-none",
      FOCUS_RING_HAS,
      "data-invalid:border-destructive",
    ],
  },
  // `tone` is the INHERITED-vs-EXPLICIT axis (the Badge/Switch `tone`
  // precedent). COLOR ONLY — the box (control height, track height, thumb size) stays on the base slots, so
  // a tone can never fight the geometry the touch floor rides on.
  //
  // `default` is the standalone slider's skin: the ember `--primary` fill + the full-weight `--foreground`
  // thumb — the ONE sanctioned accent control on a surface that shows a single slider.
  //
  // `ghost` is the INHERITED arm KnobRow pairs with `default`, and it drops the accent (§4.1 rations the ember to
  // focus + the pane's one primary):
  //  · `ghost` = INHERITED, and it paints NO FILL AT ALL. A dimmed fill still draws a bar from the rail's
  //    start to the thumb, so an unset Top-P at its 1.00 model default rendered a FULL grey meter and read
  //    as MORE set than the explicit rows beside it. Bare rail + a HOLLOW thumb sitting at the resolved
  //    effective value keeps the datum legible while carrying no magnitude claim.
  //
  //    THE THUMB IS HOLLOW, NOT MERELY MUTED (side-eye 2026-08-22 P2-3). A tint was the whole distinction,
  //    and it does not survive the state that matters most: an EXPLICIT knob at its minimum draws a
  //    zero-width fill, so at the left rail an unset knob and a true-minimum one differed by nothing but
  //    `muted-foreground` vs `foreground` on a 24px disc — and on a brand-new preset all eight sampling
  //    thumbs sit there at once, reading "everything is turned all the way down" when the truth is
  //    "nothing is set". A RING is a different SHAPE, legible at any position and at any track fill: an
  //    unfilled knob for an unfilled value. The box is untouched (the `tone` axis stays geometry-free —
  //    a 2px border on a `border-box` disc changes no measurement), so a row does not jitter when a value
  //    is promoted from inherited to explicit.
  variants: {
    tone: {
      default: { indicator: ["bg-primary", DISABLED_MARK], thumb: ["bg-foreground", DISABLED_MARK] },
      ghost: { indicator: "bg-transparent", thumb: "border-rule border-muted-foreground bg-transparent" },
    },
  },
  defaultVariants: { tone: "default" },
});

/** The D336 tone the track's invalid tint paints; the valid track reads no tone role. */
export const SLIDER_INVALID_TONE = "destructive" satisfies Tone;

// A cluster that ends where the slider's rail ends. The rail is inset by half a thumb (`control` above), so a value that is to share
// its outer edge takes the same inset. That is the knob grid folded (`Grid cols="knob"`, below the `cq-32` container step): the cluster
// rides the name's line, and the row reads from its end so the reset slot falls inboard of the number instead of past the rail.
export const SLIDER_RAIL_END = "flex flex-row items-center justify-end gap-field @max-cq-32:me-(--size-slider-inset) @max-cq-32:flex-row-reverse";
