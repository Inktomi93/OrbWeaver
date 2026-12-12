// PayloadView — the schema-driven payload renderer (refinery R3): walks a
// `RenderPlan` + the payload TOGETHER. The plan decided every widget from the SCHEMA alone; this file
// only fills values — no datum ever picks a widget here (the anti-sniffing law). The FIXED payloads and
// every custom schema render through this ONE component: the built-in surface is literally the general
// renderer applied to a hinted schema, and the schema-editor's test preview mounts the same component,
// which is what keeps the renderer honest under customs (if a custom renders poorly, THIS is the defect).
//
// PRESENTATION ORDER (the mock anatomy, generalized): verdict banners lead (the analyze frame), then the
// hero gauge with its docked prose (the score frame's gauge + summary), then everything else in schema
// order. Empty/absent values are LOAD-BEARING designed states ("—" / "none listed"), never collapses.
// Field keys are author- and model-chosen identifiers, so every payload and tone read is an own-key read.

import type { RefineryVerdict, RenderHintTone } from "@orb/contracts/refinery";
import { refineryVerdictSchema } from "@orb/contracts/refinery";
import { isPrimitive } from "@orb/kit/guards";
import { readOwnKey } from "@orb/kit/objects";
import { NO_VALUE } from "@orb/kit/strings";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Row, Stack } from "@orb/ui/layout";
import { Meter } from "@orb/ui/meter";
import { Separator } from "@orb/ui/separator";
import { Skeleton } from "@orb/ui/skeleton";
import { Heading, NoValue, Text } from "@orb/ui/text";
import type { ComponentProps, ReactElement } from "react";
import { Fragment, useState } from "react";
import { MutedLine } from "#components";
import { testId } from "#lib";
import { useCountUp } from "../hooks/use-count-up.ts";
import type { PlanField, RenderPlan, RowPlan } from "../lib/render-plan.ts";
import { armFits, dangerBelowOf } from "../lib/render-plan.ts";
import { verdictWordOf } from "../lib/verdict.ts";

export interface PayloadViewProps {
  readonly plan: RenderPlan;
  readonly payload: Record<string, unknown>;
  /** A model call for THIS payload is in flight. Drives the plan-shaped skeleton / running dim (see
   *  `PayloadView`). Optional so every existing caller keeps its meaning. @defaultValue false */
  readonly pending?: boolean;
  /** This payload LANDED from a mutation the surface itself just made — the hero gauge's ONE arrival
   *  signal (`useCountUp`'s `arrived`). The surface tracks the run ids its own mutations produced and
   *  `PayloadLane` threads the verdict down: a run the user just watched land animates, a session merely
   *  opened does not.
   *
   *  WHY IT IS THE ONLY SIGNAL (live e2e 2026-08-09, then #47). This view briefly also carried a local
   *  `awaited` latch — "did I show my own skeleton before this payload landed?" — as a second arrival
   *  signal, and on the RUN PANE, the one path the animation exists for, that latch could never fire:
   *  `PayloadLane` renders its running body (a different subtree) while the run is null, and a settled run
   *  carries a non-empty payload, so this view mounts already settled every time. It kept the money-shot
   *  CT green by serving a mount shape the run pane does not produce — the lying-instrument shape — so
   *  the latch is gone and the story drives `PayloadLane` on the real arm instead.
   *
   *  The pending arms below are NOT dead with it: `SchemaEditorDialog`'s test preview mounts this view
   *  with `pending` and an empty payload while a forge run is in flight, which is the plan-skeleton's live
   *  production caller (and is CT-pinned). What that caller loses with the latch is a count-up on a schema
   *  PREVIEW — decoration, not the answer to something the user ran. @defaultValue false */
  readonly arrived?: boolean;
}

type GaugeWidget = Extract<PlanField["widget"], { kind: "gauge" }>;
type ChipEnumWidget = Extract<PlanField["widget"], { kind: "chip-enum" }>;
type SectionWidget = Extract<PlanField["widget"], { kind: "section" }>;
type UnionWidget = Extract<PlanField["widget"], { kind: "union" }>;

const NONE_LISTED = "none listed";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A scalar's display text — the generic floor's formatter (never raw JSON: objects/arrays cannot reach
 *  it, the plan routed them to sections/rows/lists). */
function scalarText(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return NO_VALUE;
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  return isPrimitive(value) ? String(value) : JSON.stringify(value);
}

function fieldOrder(fields: readonly PlanField[]): { banners: PlanField[]; hero: PlanField | null; heroProse: PlanField | null; rest: PlanField[] } {
  const banners = fields.filter((f) => f.widget.kind === "chip-enum" && f.widget.verdict);
  const hero = fields.find((f) => f.widget.kind === "gauge" && f.widget.hero) ?? null;
  const firstProse = fields.find((f) => f.widget.kind === "prose") ?? null;
  const heroProse = hero !== null ? firstProse : null;
  // A banner CLAIMS what it docks (the axis gauge pill + the body prose) — those fields render ON the
  // banner and must never paint a second time in the rest walk (the mock shows soul exactly once).
  const bannerAxis = banners.length > 0 ? (fields.find((f) => f.widget.kind === "gauge" && !f.widget.hero) ?? null) : null;
  const bannerProse = banners.length > 0 ? firstProse : null;
  const claimed = new Set<PlanField>([...banners, hero, heroProse, bannerAxis, bannerProse].filter((f): f is PlanField => f !== null));
  return { banners, hero, heroProse, rest: fields.filter((f) => !claimed.has(f)) };
}

/** THE TWO PENDING ARMS (side-eye 2026-08-09 P1-10 + polish items 1 & 2). The feature had ZERO loading
 *  affordance and a status line that read "not run yet" while a run was in flight.
 *
 *  FIRST RUN → the PLAN-SHAPED SKELETON. The plan decided every widget from the SCHEMA alone, so the
 *  anatomy of the answer is fully known BEFORE the model returns: hero block, N verdict banners, one
 *  block per field. A generic spinner throws that away; a skeleton built from the same plan the payload
 *  will render through shows the user the shape of what is coming, and the content lands INTO its own
 *  outline instead of shoving the pane down.
 *
 *  RE-RUN → the previous payload stays, dimmed under a shimmer. The surface's founding law is that the
 *  pane never goes blank between stages, and replacing a settled result with a skeleton would break it
 *  in the one place it matters most (comparing a re-run against what you had). */
function PlanSkeleton({ plan }: { plan: RenderPlan }): ReactElement {
  const { banners, hero, rest } = fieldOrder(plan.fields);
  return (
    <Stack aria-busy={true} data-testid={testId("refineryPayloadSkeleton")} gap="block">
      {banners.map((field) => (
        <Skeleton width="full" height="controlLg" key={field.key} />
      ))}
      {hero === null ? null : <Skeleton width="full" height="avatarHero" />}
      {rest.map((field) => (
        <Skeleton width="full" height="controlMd" key={field.key} />
      ))}
    </Stack>
  );
}

export function PayloadView({ plan, payload, pending = false, arrived = false }: PayloadViewProps): ReactElement {
  const { banners, hero, heroProse, rest } = fieldOrder(plan.fields);
  const settled = Object.keys(payload).length > 0;
  if (pending && !settled) {
    return <PlanSkeleton plan={plan} />;
  }
  return (
    <Stack
      aria-busy={pending}
      // The re-run arm: the settled payload recedes rather than vanishing. `receded` eases its own opacity, a
      // compositor property, and the reduced-motion floor stills it: a static dim is a resting state, not a frozen frame.
      data-pending={pending}
      data-testid={testId("refineryPayloadView")}
      gap="block"
      receded={pending}
    >
      {banners.map((field) => (
        <VerdictBanner field={field} key={field.key} payload={payload} siblings={plan.fields} />
      ))}
      {/* ONE arrival signal: the surface vouches that this run landed under the user (see `arrived` above —
          the local latch that used to sit beside it was unreachable in production). */}
      {hero !== null ? <HeroGauge arrived={arrived} field={hero} payload={payload} prose={heroProse} /> : null}
      {rest.map((field) => (
        <FieldBlock field={field} key={field.key} value={readOwnKey(payload, field.key)} />
      ))}
    </Stack>
  );
}

/** The verdict banner (§3.3): the enum WORD is primary; the authored tone map is the tint; an
 *  `axis`-hinted bounded number (soul) docks as the side pill; the first prose sibling is the banner
 *  body. A hintless enum never reaches this — it renders as a plain row in `FieldBlock`. */
/** The author's tone TINT on an enum member (word-primary: the member is the signal, the tint is secondary — but
 *  the mock's banner IS tinted, so the tone must paint, not just ride a data attribute). It tints the banner card
 *  and a row's member ink alike.
 *  It rides `data-hint-tone`, never `data-tone` (= chip fix, whose header holds the reasoning:
 *  `data-tone` is the recipe-arm channel the ui-audit walker reads as AUTHORED IDENTITY). */
const HINT_TONE = {
  good: "success",
  warn: "warning",
  bad: "destructive",
  info: "info",
  neutral: "neutral",
} as const satisfies Readonly<Record<RenderHintTone, NonNullable<ComponentProps<typeof Card>["tone"]>>>;

// A neutral verdict sits on the surface; a toned one on its soft tint.
const HINT_VARIANT = {
  good: "soft",
  warn: "soft",
  bad: "soft",
  info: "soft",
  neutral: "surface",
} as const satisfies Readonly<Record<RenderHintTone, "surface" | "soft">>;

const PINNED_VERDICTS: readonly string[] = refineryVerdictSchema.options;

/**
 * The system verdict a member names, or `undefined` for an authored member. The analyze contract pins every analyze
 * schema's verdict to exactly the {@link RefineryVerdict} set, so a field whose members are exactly that set is the
 * system verdict and paints its display word. The render plan records no field provenance, so this is the authoring
 * belt's own exact-set test; an authored enum that only shares some spellings stays verbatim.
 */
function systemVerdictOf(widget: ChipEnumWidget, member: string): RefineryVerdict | undefined {
  const pinned = widget.members.length === PINNED_VERDICTS.length && PINNED_VERDICTS.every((verdict) => widget.members.includes(verdict));
  const parsed = refineryVerdictSchema.safeParse(member);
  return pinned && parsed.success ? parsed.data : undefined;
}

function VerdictBanner({ field, payload, siblings }: { field: PlanField; payload: Record<string, unknown>; siblings: readonly PlanField[] }): ReactElement {
  const widget = field.widget as ChipEnumWidget;
  const raw = readOwnKey(payload, field.key);
  const value = typeof raw === "string" ? raw : null;
  const verdict = value === null ? undefined : systemVerdictOf(widget, value);
  const tone = value === null ? "neutral" : (readOwnKey(widget.tones, value) ?? "neutral");
  const axis = siblings.find((f) => f.widget.kind === "gauge" && !f.widget.hero && f !== field);
  const prose = siblings.find((f) => f.widget.kind === "prose");
  const axisRaw = axis === undefined ? undefined : readOwnKey(payload, axis.key);
  const axisValue = typeof axisRaw === "number" ? axisRaw : null;
  const axisWidget = axis?.widget as GaugeWidget | undefined;
  return (
    <Card data-testid={testId("refineryVerdictBanner")} data-hint-tone={tone} tone={HINT_TONE[tone]} variant={HINT_VARIANT[tone]}>
      <Row align="center" gap="block" padding="block">
        <Stack gap="field">
          {/* A system verdict paints its display word; any other member is what the schema author wrote, an open
              vocabulary no display table covers, so it reads as content, verbatim (client-architecture-lockdown.md §3). */}
          {verdict === undefined ? (
            <Heading level={3} voice="reading">
              {value ?? <NoValue />}
            </Heading>
          ) : (
            <Heading level={3}>{verdictWordOf(verdict)}</Heading>
          )}
          {prose !== undefined ? (
            <Text cap="prose" prose={true}>
              {scalarText(readOwnKey(payload, prose.key))}
            </Text>
          ) : null}
        </Stack>
        {axis !== undefined && axisWidget !== undefined ? (
          <Row align="center" gap="field">
            <Stack align="center" gap="tight">
              <Text voice="datum">{axisValue === null ? <NoValue /> : `${axisValue}/${axisWidget.max}`}</Text>
              <Text voice="kicker">{axis.label}</Text>
            </Stack>
          </Row>
        ) : null}
      </Row>
    </Card>
  );
}

/** The hero gauge (§3.2's structural elevation): the printed numeral is the signal, the meter fill is
 *  the tint, and the docked prose is the payload's own summary. Scale = the schema's OWN bounds.
 *
 *  SIZE AND ANATOMY (side-eye 2026-08-09 P1-13). The numeral was `voice="datum"` — 13px mono, the same
 *  step as every other value on the surface — for the ONE number the whole run exists to produce, and
 *  the null arm returned `null` for the meter, collapsing the card's anatomy against this file's own
 *  "empty values are LOAD-BEARING designed states, never collapses" header. Now: the `hero` voice
 *  (the rare hero moment the type scale reserves), and the Meter shape ALWAYS renders
 *  — at `min` with no value, which is the honest drawing of "this has not been scored yet" and keeps
 *  the card the same height before and after a run (so a settling score never shifts the pane). */
function HeroGauge({
  field,
  payload,
  prose,
  arrived,
}: {
  field: PlanField;
  payload: Record<string, unknown>;
  prose: PlanField | null;
  /** The user watched this run land — so the figure counts up (`useCountUp`). */
  arrived: boolean;
}): ReactElement {
  const widget = field.widget as GaugeWidget;
  const raw = readOwnKey(payload, field.key);
  const value = typeof raw === "number" ? raw : null;
  const shown = useCountUp(value, arrived);
  // Decided by the SETTLED score, never by a frame of the ramp or by the absent arm: the meter reads
  // `shown`, so an unconditional threshold would paint a 9/10 danger-red on its way up from 0, and would
  // paint the "not scored yet" fill (parked at `min`) as a failure. Present-and-low is the only verdict.
  const danger = value !== null && value < dangerBelowOf(widget);
  return (
    <Card data-testid={testId("refineryHeroGauge")}>
      {/* STACKED, NEVER SIDE BY SIDE: the hero lives in a 15rem rail, where a numeral column beside the
          summary left the critique a ~90px column of one word per line. The figure, the meter and the
          summary each take the card's full width. */}
      <Stack gap="field" padding="block">
        <Row align="baseline" gap="tight">
          <Text as="span" data-testid={testId("refineryHeroValue")} voice="hero">
            {value === null ? <NoValue /> : String(shown)}
          </Text>
          <Text as="span" voice="gloss">
            /{widget.max}
          </Text>
          <Text voice="kicker">{field.label}</Text>
        </Row>
        <Meter
          {...(danger ? { dangerBelow: dangerBelowOf(widget) } : {})}
          kind="linear"
          label={field.label}
          max={widget.max}
          min={widget.min}
          value={value === null ? widget.min : shown}
        />
        {prose !== null ? (
          <Text cap="prose" prose={true}>
            {scalarText(readOwnKey(payload, prose.key))}
          </Text>
        ) : null}
      </Stack>
    </Card>
  );
}

/** One non-hero field — the total widget dispatch over the value (each arm is its own small renderer;
 *  the dispatch itself stays a flat total switch). */
function FieldBlock({ field, value }: { field: PlanField; value: unknown }): ReactElement {
  const widget = field.widget;
  switch (widget.kind) {
    case "gauge":
      return <GaugeRow field={field} value={value} widget={widget} />;
    case "stat":
    case "const":
    case "boolean":
    case "text":
      return <ScalarRow field={field} value={value} />;
    case "chip-enum":
      return <EnumRow field={field} value={value} widget={widget} />;
    case "prose":
      return <ProseBlock field={field} value={value} />;
    case "bullets":
      return <BulletsBlock field={field} value={value} />;
    case "number-list":
      return <NumberListRow field={field} value={value} />;
    case "rows":
      return <RowsBlock field={field} row={widget.row} value={value} />;
    case "section":
      return <SectionBlock field={field} value={value} widget={widget} />;
    case "union":
      return <UnionBlock field={field} value={value} widget={widget} />;
    default: {
      const never: never = widget;
      throw new Error(`unreachable widget: ${String(never)}`);
    }
  }
}

/** A non-hero bounded number. The `showValue` Meter renders its OWN label + `value/max` readout row (the
 *  Meter's label IS its accessible name), so the field label paints exactly ONCE here — an outer `<Text>`
 *  label beside it double-printed the name (live-drive D2 2026-08-14). The absent arm has no Meter, so it
 *  keeps a plain label + "—" pair. */
function GaugeRow({ field, widget, value }: { field: PlanField; widget: GaugeWidget; value: unknown }): ReactElement {
  const n = typeof value === "number" ? value : null;
  return (
    <Stack data-field={field.key} data-testid={testId("refineryField")} gap="tight">
      {n === null ? (
        <Row align="center" gap="row">
          <Text voice="label">{field.label}</Text>
          <Text voice="gloss">
            <NoValue />
          </Text>
        </Row>
      ) : (
        <Meter dangerBelow={dangerBelowOf(widget)} kind="linear" label={field.label} max={widget.max} min={widget.min} showValue={true} value={n} />
      )}
    </Stack>
  );
}

function ScalarRow({ field, value }: { field: PlanField; value: unknown }): ReactElement {
  return (
    <Row align="center" data-field={field.key} data-testid={testId("refineryField")} gap="row">
      <Text voice="label">{field.label}</Text>
      <Text voice="code">{scalarText(value)}</Text>
    </Row>
  );
}

// Like the verdict banner: a system verdict paints its display word, and an authored member reads verbatim as content,
// tinted by the author's own tone map, never as a status chip (client-architecture-lockdown.md §3).
function EnumRow({ field, widget, value }: { field: PlanField; widget: ChipEnumWidget; value: unknown }): ReactElement {
  const v = typeof value === "string" ? value : null;
  const tone = v === null ? "neutral" : (readOwnKey(widget.tones, v) ?? "neutral");
  const verdict = v === null ? undefined : systemVerdictOf(widget, v);
  return (
    <Row align="center" data-field={field.key} data-testid={testId("refineryField")} gap="row">
      <Text voice="label">{field.label}</Text>
      {v === null ? (
        <Text voice="gloss">
          <NoValue />
        </Text>
      ) : (
        <Text data-hint-tone={tone} tone={HINT_TONE[tone] ?? "neutral"} {...(verdict === undefined ? { voice: "reading" } : {})}>
          {verdict === undefined ? v : verdictWordOf(verdict)}
        </Text>
      )}
    </Row>
  );
}

function ProseBlock({ field, value }: { field: PlanField; value: unknown }): ReactElement {
  return (
    <Stack data-field={field.key} data-testid={testId("refineryField")} gap="tight">
      <Text voice="kicker">{field.label}</Text>
      <Text cap="prose" prose={true}>
        {scalarText(value)}
      </Text>
    </Stack>
  );
}

function BulletsBlock({ field, value }: { field: PlanField; value: unknown }): ReactElement {
  const items = Array.isArray(value) ? value : [];
  return (
    <Stack data-field={field.key} data-testid={testId("refineryField")} gap="tight">
      <Text voice="kicker">{field.label}</Text>
      {items.length === 0 ? (
        <MutedLine>{NONE_LISTED}</MutedLine>
      ) : (
        <Stack gap="tight" role="list">
          {items.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: bullet slots contain controlled text only, without row-local state.
            <Row align="start" gap="field" key={i} role="listitem">
              <Text voice="gloss">•</Text>
              <Text>{scalarText(item)}</Text>
            </Row>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function NumberListRow({ field, value }: { field: PlanField; value: unknown }): ReactElement {
  const items = Array.isArray(value) ? value : [];
  return (
    <Row align="center" data-field={field.key} data-testid={testId("refineryField")} gap="row">
      <Text voice="label">{field.label}</Text>
      <Text voice="datum">{items.length === 0 ? NONE_LISTED : items.map(scalarText).join(" · ")}</Text>
    </Row>
  );
}

function SectionBlock({ field, widget, value }: { field: PlanField; widget: SectionWidget; value: unknown }): ReactElement {
  const record = isRecord(value) ? value : {};
  return (
    <Card data-field={field.key} data-testid={testId("refineryField")}>
      <Stack gap="row" padding="block">
        <Text voice="kicker">{field.label}</Text>
        {widget.fields.map((child) => (
          <FieldBlock field={child} key={child.key} value={readOwnKey(record, child.key)} />
        ))}
      </Stack>
    </Card>
  );
}

/** Presentation dispatch: the FIRST arm whose broad shape fits renders the value (the lifted zod already
 *  discriminated at the parse seam — `armFits` never validates, only picks a dress). */
function UnionBlock({ field, widget, value }: { field: PlanField; widget: UnionWidget; value: unknown }): ReactElement {
  const arm = widget.arms.find((a) => armFits(a, value)) ?? widget.arms[0];
  return arm === undefined ? (
    <Text voice="gloss">
      <NoValue />
    </Text>
  ) : (
    <FieldBlock field={{ ...field, widget: arm }} value={value} />
  );
}

/** The assay rows (§3.2's `array<object>` arm): a fixed per-schema row anatomy — header chips, the
 *  bounded-number score bar, and the accordion body (FORK A: one open at a time).
 *
 *  THE ROWS ARE NOT CARDS (chrome diet CD1/CD2; side-eye 2026-08-17, finding d). Each entry is a label, a
 *  one-character number and a hairline — a DATUM — and each wore a bordered, rounded, padded card: six of
 *  them ate ~490px in a 240px rail while the hero, which carries the number the run exists to produce, took
 *  ~130px, so the priority improvements sat below the fold behind boxes drawn around single numbers. They
 *  separate the way the lane's own rails do — a hairline between siblings — which is also what CD2 demands
 *  the moment this block renders inside a `section` widget's card. The accordion BUTTON is the interactive
 *  island and keeps its own affordance; the frame around it was never the thing you could press. */
function RowsBlock({ field, row, value }: { field: PlanField; row: RowPlan; value: unknown }): ReactElement {
  const items = Array.isArray(value) ? value.filter(isRecord) : [];
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  return (
    <Stack data-field={field.key} data-testid={testId("refineryField")} gap="tight">
      <Row align="center" gap="row">
        <Text voice="kicker">{field.label}</Text>
        <Text voice="gloss">{items.length === 0 ? NONE_LISTED : `${items.length} entries`}</Text>
      </Row>
      {items.map((item, i) => {
        const scoreWidget = row.score?.widget as GaugeWidget | undefined;
        const scoreRaw = row.score === null ? undefined : readOwnKey(item, row.score.key);
        const scoreValue = typeof scoreRaw === "number" ? scoreRaw : null;
        const open = openIndex === i;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: assay positions belong to the immutable payload owner; production mounts reset that owner between results.
          <Fragment key={i}>
            {i === 0 ? null : <Separator />}
            <Stack gap="tight">
              <Button
                aria-expanded={open}
                justify="start"
                data-testid={testId("refineryAssayRow")}
                variant="ghost"
                onClick={(): void => setOpenIndex(open ? null : i)}
                size="sm"
              >
                <Row align="center" gap="row">
                  {row.header.map((h) => (
                    <Text as="span" ink={h === row.header[0] ? "inherit" : undefined} key={h.key} voice={h === row.header[0] ? "label" : "gloss"}>
                      {scalarText(readOwnKey(item, h.key))}
                    </Text>
                  ))}
                  {scoreValue !== null && scoreWidget !== undefined ? (
                    <Text ink="inherit" as="span" voice="datum">
                      ({scoreValue})
                    </Text>
                  ) : null}
                </Row>
              </Button>
              {scoreValue !== null && scoreWidget !== undefined && row.score !== null ? (
                <Meter
                  dangerBelow={dangerBelowOf(scoreWidget)}
                  kind="linear"
                  label={row.score.label}
                  max={scoreWidget.max}
                  min={scoreWidget.min}
                  value={scoreValue}
                />
              ) : null}
              {open ? row.body.map((b) => <FieldBlock field={b} key={b.key} value={readOwnKey(item, b.key)} />) : null}
            </Stack>
          </Fragment>
        );
      })}
    </Stack>
  );
}
