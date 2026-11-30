// Consumer: the refinery payload view (bounded-number fields — the hero readout and the `showValue` row, payload-view.tsx).
// The rpg HUD resource/pool widgets (D58) are not built; they inherit a consumed primitive rather than a sealed one.
// Base UI Meter.Root supplies the a11y shell (role="meter", aria-valuemin/max/now, aria-valuetext)
// while custom SVG/div geometry (arc/milestone) rides as its CHILDREN, not via `render` —
// Meter.Root always appends a visually-hidden span into `children`, and replacing the root with an
// `<svg>` would inject that span inside it (invalid).
import type { MeterRootProps as BaseMeterRootProps } from "@base-ui/react/meter";
import { Meter as BaseMeter } from "@base-ui/react/meter";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { pixelFrameLayer, pixelShapeAttrs } from "#lib";
import { arcMeterVariants, linearMeterVariants, meterVariants } from "./variants.ts";

/** The bar's dress: the plain rounded track, or a pixel bar (a framed track and fill cut from the Cozy Pixel kit, tinted by
 *  the theme). Only a linear meter has a bar to dress. */
export type MeterSkin = "plain" | "pixel";

export type MeterProps = MeterCommonProps &
  (
    | { /** Presentation of the magnitude — same data, different dress. */ readonly kind: "linear" /** @defaultValue "plain" */; readonly skin?: MeterSkin }
    | { readonly kind: "arc"; readonly skin?: "plain" }
  );

interface MeterCommonProps {
  value: NonNullable<BaseMeterRootProps["value"]>;
  /** @defaultValue 100 */
  max?: BaseMeterRootProps["max"];
  /** @defaultValue 0 */
  min?: BaseMeterRootProps["min"];
  /** Tick positions in value space (rendered on linear; arc has no tick geometry). */
  milestones?: number[];
  /** When `value < dangerBelow` the fill swaps to the danger INTENT token. */
  dangerBelow?: number;
  /** Accessible name — names the meter (aria); also the visible label text when `showValue`. */
  label: string;
  /** Render the visible label + value readout row above the geometry. @defaultValue false */
  showValue?: boolean;
  /** How the value is ANNOUNCED (aria-valuetext) and shown (the `showValue` readout). `"scale"` (the
   *  default) speaks the value on its OWN bounds — `8/10`, `8 of 10` — so a schema-bounded score never
   *  announces as a percentage of its range; `"percent"` opts back into Base UI's fraction-of-(min,max)
   *  readout for the rare surface where a 0-100% reading is the honest one. An explicit `formatValue` /
   *  `getAriaValueText` overrides either. @defaultValue "scale" */
  readout?: "scale" | "percent";
  formatValue?: (formattedValue: string, value: number) => ReactNode;
  format?: BaseMeterRootProps["format"];
  locale?: BaseMeterRootProps["locale"];
  getAriaValueText?: BaseMeterRootProps["getAriaValueText"];
  className?: string;
}

const DEFAULT_MAX = 100;
const PERCENT_MAX = 100;

// Arc geometry (SVG viewBox units — named per biome noMagicNumbers).
const ARC_SIZE = 48;
const ARC_STROKE = 6;
const ARC_CENTER = ARC_SIZE / 2;
const ARC_RADIUS = ARC_CENTER - ARC_STROKE / 2;
/** 270° gauge sweep — the classic dial, gap centered at the bottom. */
const ARC_SWEEP = 0.75;
const ARC_START_DEG = 135;
const ARC_CIRCUMFERENCE = 2 * Math.PI * ARC_RADIUS;

function toFraction(value: number, min: number, max: number): number {
  if (max <= min) {
    return 0;
  }
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

function pct(fraction: number): string {
  return `${fraction * PERCENT_MAX}%`;
}

interface GeometryProps {
  readonly fraction: number;
  readonly ticks: number[];
  readonly danger: boolean;
}

// The pixel bar: the framed track and, inside it, the framed fill at the value's share of the track's inner width (a
// runtime value, so it rides `style`). Ticks have no pixel art, so the pixel bar draws none.
function PixelGeometry({ fraction, danger }: GeometryProps): ReactElement {
  const share: CSSProperties & Record<"--orb-meter-fraction", number> = { "--orb-meter-fraction": fraction };
  return (
    <div data-slot="meter-track" {...pixelShapeAttrs("bar-frame", "card", false)} style={share}>
      {pixelFrameLayer()}
      <div data-slot="fill" {...pixelShapeAttrs("bar-fill", "tone", false)} data-pixel-danger={danger ? "" : undefined}>
        {pixelFrameLayer()}
      </div>
    </div>
  );
}

function LinearGeometry({ fraction, ticks, danger }: GeometryProps): ReactElement {
  const slots = linearMeterVariants({ danger });
  return (
    <div className={slots.root()} data-slot="meter-track">
      <div className={slots.fill()} data-slot="fill" style={{ width: pct(fraction) }} />
      {ticks.map((tick) => (
        <div className={slots.tick()} data-slot="tick" key={tick} style={{ left: pct(tick) }} />
      ))}
    </div>
  );
}

function ArcGeometry({ fraction, danger }: GeometryProps): ReactElement {
  const slots = arcMeterVariants({ danger });
  const rotate = `rotate(${ARC_START_DEG} ${ARC_CENTER} ${ARC_CENTER})`;
  return (
    <svg aria-hidden={true} className={slots.root()} data-slot="meter-track" viewBox={`0 0 ${ARC_SIZE} ${ARC_SIZE}`}>
      <circle
        className={slots.track()}
        cx={ARC_CENTER}
        cy={ARC_CENTER}
        fill="none"
        r={ARC_RADIUS}
        stroke="currentColor"
        strokeDasharray={`${ARC_SWEEP * ARC_CIRCUMFERENCE} ${ARC_CIRCUMFERENCE}`}
        strokeLinecap="round"
        strokeWidth={ARC_STROKE}
        transform={rotate}
      />
      <circle
        className={slots.fill()}
        cx={ARC_CENTER}
        cy={ARC_CENTER}
        data-slot="fill"
        fill="none"
        r={ARC_RADIUS}
        stroke="currentColor"
        strokeDasharray={`${fraction * ARC_SWEEP * ARC_CIRCUMFERENCE} ${ARC_CIRCUMFERENCE}`}
        strokeLinecap="round"
        strokeWidth={ARC_STROKE}
        transform={rotate}
      />
    </svg>
  );
}

function renderGeometry(kind: MeterProps["kind"], skin: MeterSkin, geo: GeometryProps): ReactElement {
  if (kind === "arc") {
    return <ArcGeometry {...geo} />;
  }
  return skin === "pixel" ? <PixelGeometry {...geo} /> : <LinearGeometry {...geo} />;
}

/** Pure magnitude display — knows nothing of HP/reputation. */
export function Meter({
  kind,
  skin = "plain",
  value,
  max = DEFAULT_MAX,
  min,
  milestones,
  dangerBelow,
  label,
  showValue = false,
  readout = "scale",
  formatValue,
  format,
  locale,
  getAriaValueText,
  className,
}: MeterProps): ReactElement {
  const lower = min ?? 0;
  const fraction = toFraction(value, lower, max);
  const danger = dangerBelow !== undefined && value < dangerBelow;
  const ticks = (milestones ?? []).map((milestone) => toFraction(milestone, lower, max));
  const wrap = meterVariants({ kind });
  const geometry = renderGeometry(kind, skin, { fraction, ticks, danger });

  // SCALE-HONEST BY DEFAULT ("scale honesty"; live-drive D1 2026-08-14). Base UI's
  // Meter.Root formats BOTH aria-valuetext AND the Meter.Value readout as a PERCENT of (min,max) when it is
  // handed no formatter — so a 1-10 score announces "89%" while its numeral reads 9. The meter must speak
  // its OWN bounds: `readout="scale"` (the default) shows `value/max` and announces `value of max`;
  // `readout="percent"` (undefined formatters ⇒ Base UI's fraction-of-range) is the opt-in. An explicit
  // `formatValue` / `getAriaValueText` still wins over the default.
  const onScale = readout === "scale";
  const clampToScale = (v: number): number => Math.min(max, Math.max(lower, v));
  const scaleAriaText: BaseMeterRootProps["getAriaValueText"] =
    getAriaValueText ?? (onScale ? (_formatted: string, v: number): string => `${clampToScale(v)} of ${max}` : undefined);
  const scaleValueText: MeterProps["formatValue"] =
    formatValue ?? (onScale ? (_formatted: string, v: number): ReactNode => `${clampToScale(v)}/${max}` : undefined);

  return (
    <BaseMeter.Root
      // With the visible label shown, Meter.Label names the meter; otherwise the name rides aria-label.
      aria-label={showValue ? undefined : label}
      className={wrap.root({ className })}
      data-slot="meter"
      format={format}
      getAriaValueText={scaleAriaText}
      locale={locale}
      max={max}
      min={lower}
      value={value}
    >
      {showValue ? (
        <div className={wrap.header()} data-slot="meter-header">
          <BaseMeter.Label className={wrap.label()} data-slot="meter-label">
            {label}
          </BaseMeter.Label>
          <BaseMeter.Value className={wrap.value()} data-slot="meter-value">
            {scaleValueText ?? null}
          </BaseMeter.Value>
        </div>
      ) : null}
      {geometry}
    </BaseMeter.Root>
  );
}
