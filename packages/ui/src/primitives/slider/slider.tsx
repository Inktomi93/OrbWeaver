import type { SliderRootProps } from "@base-ui/react/slider";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useState } from "react";
import type { VariantProps } from "tailwind-variants";
import { cn, variantAttrs } from "#lib";
import { useFieldIdentity } from "#primitives/field";
import { SLIDER_INVALID_TONE, sliderVariants } from "./variants.ts";

// A range slider carries an array value → one thumb per entry; a single slider carries a scalar.
function thumbCount(value: number | readonly number[] | null | undefined): number {
  return Array.isArray(value) ? value.length : 1;
}

// `orientation` is narrowed OUT: Base UI accepts "vertical" but the variants ship no vertical CSS branch.
export interface SliderProps<Value extends number | readonly number[] = number>
  extends Omit<SliderRootProps<Value>, "orientation">,
    VariantProps<typeof sliderVariants> {
  className?: string;
  /** Visible label. When it is rendered it IS the thumb's accessible name (Base UI wires the
   *  association); a single-thumb slider therefore takes no `aria-label` at all — see `thumbLabels`. */
  label?: ReactNode;
  /**
   * Accessible names per thumb (index-aligned) — the range endpoints ("Minimum"/"Maximum"), or the ONE
   * name of a single-thumb slider that renders NO visible `label` (the KnobRow / talkativeness shape,
   * where the name lives in the row beside the rail).
   *
   * IGNORED for a single thumb whenever `label` is rendered, and that is the point (§13.10 N1 — visible
   * text beats `aria-label`). Base UI drops the label association the instant ANY `aria-label` reaches
   * the thumb (`SliderThumb.js`, the aria-labelledby prop falls back to the label id ONLY while
   * aria-label is null), so a seal that passed both shipped two independent name sources over one control —
   * the pixels said one thing and the accessibility tree announced the other, with nothing to keep them
   * in step. A range keeps its per-thumb names because one visible label cannot name two ends.
   */
  thumbLabels?: readonly string[];
  /**
   * Description id(s) for the THUMB — the element that actually carries the value for assistive tech (Base
   * UI's thumb wraps the real range input; a spread on the Root lands on a wrapper `<div>` that describes
   * nothing, the same footgun `NumberField` documents). Use it to attach a provenance/clamp gloss rendered
   * beside the control, so the line belongs to its own row instead of fusing with its neighbours' text.
   */
  thumbDescribedBy?: string | undefined;
  /**
   * `aria-valuetext` for the THUMB — the human reading of a position whose NUMBER is not the fact.
   *
   * Minted for the KnobRow's inherited arm (side-eye 2026-08-19 P1-2): an unset knob paints no fill and
   * parks its thumb at the resolved effective value — or at `min` when the funnel reports none — while the
   * native range still announced a bare `0`. Eight thumbs then read "everything at minimum" to a screen
   * reader, which is the exact opposite of "inherited". The DISPLAY carried the distinction (bare rail,
   * muted thumb) and the a11y tree did not.
   *
   * Base UI forwards this to the real `<input type=range>` inside the thumb, so it replaces the announced
   * number rather than decorating it. Omit wherever the number IS the fact — a valuetext that restates the
   * value is noise.
   */
  thumbValueText?: string | undefined;
  showValue?: boolean;
  formatValue?: (formattedValues: readonly string[], values: readonly number[]) => ReactNode;
  /**
   * Named stops drawn under the rail, each word under its value: the scale's own vocabulary ("Ban", "No effect",
   * "Boost"), visible at every pointer. They are hidden from assistive tech, which reads the thumb; pair them with a
   * `thumbValueText` that names the current value in the same words.
   */
  marks?: readonly SliderMark[];
}

// One named stop under a slider's rail.
interface SliderMark {
  readonly value: number;
  readonly label: string;
}

const PERCENT = 100;

// Where a stop sits along the rail, as a percentage of the inset Control, and which end its word keeps to.
function markPlace(value: number, min: number, max: number): { readonly percent: number; readonly edge: "start" | "end" | "middle" } {
  const percent = ((value - min) / (max - min)) * PERCENT;
  if (percent <= 0) {
    return { percent: 0, edge: "start" };
  }
  return percent >= PERCENT ? { percent: PERCENT, edge: "end" } : { percent, edge: "middle" };
}

// Base UI's own range defaults, so a slider that states no bounds places its stops where its thumb goes.
const BASE_MIN = 0;
const BASE_MAX = 100;

// The inner stops whose word would come within the marks box's column gap of a kept neighbour's, end stops included.
// The end stops always show: they are the scale's bounds. Measured from the laid-out words, so any label length and any
// width is answered, and a hidden word keeps its layout box so the next measure still knows its width.
function crowdedMarks(box: HTMLElement): ReadonlySet<number> {
  const words = [...box.querySelectorAll<HTMLElement>('[data-slot="slider-mark-word"]')].map((word) => ({
    value: Number(word.dataset["value"]),
    rect: word.getBoundingClientRect(),
  }));
  const first = words[0];
  const last = words.at(-1);
  const inner = words.slice(1, -1);
  if (first === undefined || last === undefined || inner.length === 0) {
    return new Set();
  }
  const gap = Number.parseFloat(getComputedStyle(box).columnGap) || 0;
  const crowded = new Set<number>();
  let keptRight = first.rect.right;
  for (const word of inner) {
    if (word.rect.left >= keptRight + gap && word.rect.right + gap <= last.rect.left) {
      keptRight = word.rect.right;
    } else {
      crowded.add(word.value);
    }
  }
  return crowded;
}

function sameValues(left: ReadonlySet<number>, right: ReadonlySet<number>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

// The named stops under the rail, re-measured whenever their box changes width.
function SliderMarks({
  marks,
  min,
  max,
  slots,
}: {
  readonly marks: readonly SliderMark[];
  readonly min: number | undefined;
  readonly max: number | undefined;
  readonly slots: ReturnType<typeof sliderVariants>;
}): ReactElement {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [crowded, setCrowded] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    if (box === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const next = crowdedMarks(box);
      setCrowded((held) => (sameValues(held, next) ? held : next));
    });
    observer.observe(box);
    return (): void => observer.disconnect();
  }, [box]);
  return (
    <div aria-hidden={true} className={slots.marks()} data-slot="slider-marks" ref={setBox}>
      {marks.map((mark) => {
        const place = markPlace(mark.value, min ?? BASE_MIN, max ?? BASE_MAX);
        return (
          <span
            className={slots.mark()}
            data-edge={place.edge}
            data-hidden={crowded.has(mark.value) ? "" : undefined}
            data-slot="slider-mark"
            key={mark.value}
            style={place.edge === "end" ? { insetInlineEnd: 0 } : { insetInlineStart: `${String(place.percent)}%` }}
          >
            <span data-slot="slider-mark-word" data-value={mark.value}>
              {mark.label}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * Single or range: pass a scalar for one thumb, or an array (`value={[lo, hi]}`) for a range.
 *
 * `tone` picks the KnobRow arm: `default` = EXPLICIT, `ghost` = INHERITED (NO fill, hollow thumb — the
 * thumb still sits at the resolved effective value, so the datum is never hidden, but a bare rail makes no
 * magnitude claim about a value you did not set; §4.1).
 */
export function Slider<Value extends number | readonly number[] = number>(props: SliderProps<Value>): ReactElement {
  const { className, label, thumbLabels, thumbDescribedBy, thumbValueText, showValue = false, formatValue, tone, marks, ...rootProps } = props;
  const slots = sliderVariants({ tone });
  const { name } = useFieldIdentity(undefined, rootProps.name);
  const count = thumbCount(rootProps.value ?? rootProps.defaultValue);
  const isRange = count > 1;
  const hasLabel = label !== undefined && label !== null;
  // ONE NAMING PATH (§13.10 N1): a rendered <Slider.Label> names the single thumb through Base UI's
  // own association, so the string form is passed ONLY where no label is rendered. A range always names its
  // endpoints itself — one label cannot say "minimum" and "maximum".
  const thumbAriaLabels = isRange || !hasLabel ? thumbLabels : undefined;

  return (
    <BaseSlider.Root className={cn(slots.root(), className)} data-slot="slider-root" {...rootProps} {...(name === undefined ? {} : { name })}>
      {hasLabel || showValue ? (
        <div className={slots.header()} data-slot="slider-header">
          {hasLabel ? (
            <BaseSlider.Label className={slots.label()} data-slot="slider-label">
              {label}
            </BaseSlider.Label>
          ) : null}
          {showValue ? (
            <BaseSlider.Value className={slots.value()} data-slot="slider-value">
              {formatValue ?? null}
            </BaseSlider.Value>
          ) : null}
        </div>
      ) : null}
      <BaseSlider.Control className={slots.control()} data-slot="slider-control">
        <BaseSlider.Track className={slots.track()} data-slot="slider-track" data-tone={SLIDER_INVALID_TONE}>
          <BaseSlider.Indicator className={slots.indicator()} data-slot="slider-indicator" />
        </BaseSlider.Track>
        {/* THUMBS ARE SIBLINGS OF THE TRACK, never children of it. The track clips (`overflow-hidden`, so
            the rail's rounded caps trim the Indicator's square fill); a `size-(--size-slider-thumb)` (24px) knob
            nested inside that 6px rail was clipped to a 6px sliver — a flat rectangle where the knob should
            be, and a hit area 6px tall while its border box still measured a full 24×24 (design-audit
            `clipped-overflow` ×8 on the appearance pane, #86 lead 2; the box is why a rect-based census
            never saw it). Base UI positions each thumb `position:absolute` at `insetInlineStart: <pct>` /
            `top: 50%` against its nearest positioned ancestor — the Control (its `relative` class, in variants.ts),
            whose content box is exactly the track's box, so the geometry is unchanged. */}
        {/* STAMP SITE: the THUMB. `tone` repaints the indicator AND the thumb, and the thumb is
            the interactive element (role=slider, the knob the tap-target census targets) — the indicator
            is decorative fill no census keys on. */}
        {Array.from({ length: count }, (_unused, index) => (
          <BaseSlider.Thumb
            aria-describedby={thumbDescribedBy}
            aria-label={thumbAriaLabels?.[index]}
            aria-valuetext={thumbValueText}
            className={slots.thumb()}
            data-slot="slider-thumb"
            {...variantAttrs(sliderVariants, { tone })}
            index={isRange ? index : undefined}
            // biome-ignore lint/suspicious/noArrayIndexKey: Base UI Thumb.index identifies the value slot; changing its numeric value does not change thumb identity.
            key={index}
          />
        ))}
      </BaseSlider.Control>
      {marks === undefined || marks.length === 0 ? null : <SliderMarks marks={marks} max={rootProps.max} min={rootProps.min} slots={slots} />}
    </BaseSlider.Root>
  );
}
