// The CONTEXT readout's shared PARTS. Every panel is built from the same
// three atoms so six panels read as one instrument rather than six drawings:
//
//   DatumRow   — `label · value ⟨provenance⟩`, the mock's `.drow`: label voice left, datum voice right.
//   EffectiveProfile — the §4.3 resolver's rows, the readout's spine (the no-selection panel and the
//                Params panel are the SAME projection pointed at different presets — stated, not hidden).
//   CapabilityCard   — model · window · output cap · honored knobs for the selected readout connection.
//
// READ-ONLY BY CONSTRUCTION (§16 invariant i): nothing here takes a mutation callback. The only
// interactions the whole readout carries are the sanctioned SELECTION echoes, and those live on the
// panels that own a list.

import type { AxesCarriage, AxisCarriage, ComposeAxis, GenerationRead, ResolvedWarning } from "@orb/contracts/inference";
import { COMPOSE_AXES, contextLimitSource, leafAt, outputLimitSource, settableWindowMax, winnerOf } from "@orb/contracts/inference";
import type { EffectiveKnob, EffectiveKnobReading } from "@orb/contracts/preset";
import { EFFECTIVE_KNOBS } from "@orb/contracts/preset";
import { modelDisplayName } from "@orb/kit/model-name";
import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine, Notice } from "#components";
import { SkeletonRows } from "#data";
import {
  AXIS_REFUSAL_WORDS,
  AXIS_TRAIT_WORDS,
  axisCarriedLine,
  COMPOSE_AXIS_LABELS,
  CONNECTIONS_LIST_ADDRESS,
  DIALOG_VERBS,
  resolvedWarningText,
  unsentSamplersLine,
} from "#lib";
import type { EffectiveProfileRow } from "#src/features/preset/lib/effective-knobs.ts";
import { honoredKnobLabels, MIROSTAT_SKIPPED_GLOSS, previewRouteLabel, provenanceSuffix } from "#src/features/preset/lib/effective-knobs.ts";
import { formatCount } from "#src/features/preset/lib/format-count.ts";
import { knobLabel } from "#src/features/preset/lib/preset-control-copy.ts";
import {
  PRESET_CONTEXT_LIMIT_NAME,
  PRESET_DERIVED_INPUT_SUFFIX,
  PRESET_ESTIMATED_LIMIT_SUFFIX,
  PRESET_OPEN_CONNECTIONS_NAME,
  PRESET_READOUT_MAX_INPUT_LABEL,
  PRESET_READOUT_OUTPUT_CAP_LABEL,
  resolvedForLabel,
} from "#src/features/preset/lib/preset-names.ts";
import { failureCause, resolveFailureCopy, resolveFailureMessage } from "#src/features/preset/lib/resolve-failure.ts";
import { openConfigTo } from "#state";

/** ONE number format across the whole readout, so two producers never print `1,500` beside `8192`. EVERY
 *  integer groups (`2048` → `2,048`). A fraction prints as authored (a temperature is not a magnitude you
 *  group); a non-number passes through untouched. */
function formatKnobValue(value: number | string | undefined): string {
  if (typeof value !== "number") {
    return String(value);
  }
  return formatCount(value);
}

export interface DatumRowProps {
  readonly label: string;
  readonly value: string;
  /** The terse rung/source suffix, quieter than the value (`2048 default`). */
  readonly suffix?: string | null;
}

export function DatumRow({ label, value, suffix }: DatumRowProps): ReactElement {
  return (
    <Row align="baseline" gap="row" justify="between">
      <Text voice="label">{label}</Text>
      <Row align="baseline" gap="field">
        <Text voice="datum">{value}</Text>
        {suffix === undefined || suffix === null ? null : <Text voice="gloss">{suffix}</Text>}
      </Row>
    </Row>
  );
}

/** One placeholder ROW per row the settled profile will fill (the funnel's knobs + the window row) — enough
 *  to hold the panel's height so the readout does not jump when the resolve lands.
 *
 *  It rides `shape="datum"`, not the default `line`. A skeleton that does not shape-match its settled state
 *  does the opposite of its stated job: `control-lg` bars are far taller than the settled panel, so every
 *  landing resolve would COLLAPSE the readout — the jump the placeholder is here to prevent. The `datum` arm is `DatumRow`'s own anatomy (a label bar and
 *  a value bar on one text-height line, stacked on `tight`), so pending and settled are the same box. */
const PENDING_ROWS = 4;

// A knob the server skips this turn says so in place of the rung that produced its value.
function readingSuffix(knob: EffectiveKnob, reading: EffectiveKnobReading, skipped: ReadonlySet<string> | undefined): string | null {
  if (skipped?.has(knob) === true) {
    return MIROSTAT_SKIPPED_GLOSS;
  }
  return provenanceSuffix(reading.provenance);
}

/** The resolved generation profile — the funnel's OWN output (§4.3), never a client re-derivation.
 *
 *  PENDING IS NOT AN EMPTY STATE (the rule `CapabilityGate` follows). `preset.resolveEffective` returns a REQUIRED `EffectivePreset` and resolves against whatever chat
 *  model the caller has, THROWING when routing is broken or no model is set — so an absent profile is a read
 *  that has not LANDED or one that FAILED. A "Connect a chat model" line on every absent read would flash at
 *  users who have one connected, and on a routing failure it would name the wrong cause. The REACHABLE arms are
 *  the caller's boundary states: {@link EffectiveProfilePending}, a shape-matched skeleton that asserts nothing,
 *  and {@link EffectiveProfileFailure}, which says a missing chat model plainly when the server's coded refusal
 *  names one, and otherwise shows the server's own message.
 *
 *  WHICH CAUSE THAT FAILURE NAMES IS DERIVED, NOT ASSERTED. An unconditional "this is a routing problem"
 *  over a RAW TRANSPORT STRING would tell a preset deleted in another tab (`NOT_FOUND`), a 500 and a dropped
 *  socket that they had a routing fault. The verdict is kept VERBATIM for the error that earns it and withheld otherwise — see `lib/resolve-failure.ts`, which
 *  states the fork and the code map. A `Retry` sits under the band because a transient read failure must not
 *  be a dead end (UI-Arch §4.3 rule 1, the `QueryErrorState` grammar). */
export function EffectiveProfile({
  effective,
  contextWindow,
  contextSetByPreset = false,
  skipped,
}: {
  readonly effective: EffectiveProfileRow;
  /** The knobs the server will not run this turn (`mirostatSkipped`): their rows say so in place of a rung. */
  readonly skipped?: ReadonlySet<string> | undefined;
  /** The model's context window — the ONE row the funnel deliberately does not resolve (`maxContextTokens`
   *  is our history soft-cap, not a wire knob), and which the mock nonetheless prints because it IS part of
   *  what the next turn will do. It came from the capability read, exactly as the deck's own ghost does
   *  (side-eye F-13: the value existed and had no row). */
  readonly contextWindow?: number | undefined;
  /** The preset's Max context set that window (a route whose window the request sends), so the row says so. */
  readonly contextSetByPreset?: boolean;
}): ReactElement {
  const rows = EFFECTIVE_KNOBS.flatMap((knob) => {
    const reading = effective.knobs[knob];
    return reading === undefined ? [] : [{ knob, reading }];
  });
  return (
    <Section kicker="Effective generation">
      {rows.length === 0 && contextWindow === undefined ? (
        <MutedLine>This model resolves no generation knobs. It takes the prompt and nothing else.</MutedLine>
      ) : (
        <Stack gap="tight">
          {/* DISPLAY names, never the schema key (side-eye F-13): the read is keyed by `maxOutputTokens`,
              the reader wants "max output". */}
          {rows.map(({ knob, reading }) => (
            <DatumRow key={knob} label={knobLabel(knob)} suffix={readingSuffix(knob, reading, skipped)} value={formatKnobValue(reading.value)} />
          ))}
          {contextWindow === undefined ? null : (
            <DatumRow label={knobLabel("maxContextTokens")} suffix={contextSetByPreset ? "preset" : "window"} value={formatKnobValue(contextWindow)} />
          )}
        </Stack>
      )}
      <Text data-slot="effective-profile-signature" voice="gloss">
        {resolvedForLabel(effective.model)} {previewRouteLabel(effective.route)}
      </Text>
    </Section>
  );
}

/** The profile's PENDING arm — a shape-matched skeleton that asserts nothing. */
export function EffectiveProfilePending(): ReactElement {
  return (
    <Section kicker="Effective generation">
      {/* The ONE placeholder-row home (`SkeletonRows`) — never a hand-assembled stack of `Skeleton`s and
          never a spinner flash. It carries its own `aria-busy`. */}
      <SkeletonRows count={PENDING_ROWS} shape="datum" />
    </Section>
  );
}

/** The failure band: what failed, the server's own words, what to do, and a Retry. `role="alert"` so AT
 *  announces the state rather than leaving a silently-swapped region (the `RpgErrorState` grammar); the
 *  cause it names comes from `lib/resolve-failure.ts`, never from this file's opinion.
 *
 *  `error` is the thrown OBJECT, not a pre-extracted message: the band discriminates on the structured
 *  `data.code` tRPC puts there, so the typed no-chat-model refusal names its own cause. */
export function EffectiveProfileFailure({ error, onRetry }: { readonly error: unknown; readonly onRetry: () => void }): ReactElement {
  const copy = resolveFailureCopy(error);
  const message = resolveFailureMessage(error);
  // No model for chat is a state, not a failure: it is said plainly, with the door to Connections instead of a Retry.
  if (failureCause(error) === "no-model") {
    return (
      <Section kicker="Effective generation">
        <Notice
          action={
            <Button variant="outline" onClick={(): void => openConfigTo(CONNECTIONS_LIST_ADDRESS.group, CONNECTIONS_LIST_ADDRESS.sub)} size="sm" type="button">
              {PRESET_OPEN_CONNECTIONS_NAME}
            </Button>
          }
          detail={[copy.guidance]}
          title={copy.headline}
          tone="neutral"
        />
      </Section>
    );
  }
  return (
    <Section kicker="Effective generation">
      <Notice
        action={
          <Button variant="outline" onClick={onRetry} size="sm" type="button">
            {DIALOG_VERBS.retry}
          </Button>
        }
        alert={true}
        detail={message === null ? [copy.guidance] : [message, copy.guidance]}
        title={copy.headline}
        tone="warning"
      />
    </Section>
  );
}

// On a route whose request sends the window, the resolved one is only the default a preset can raise, up to the trained maximum.
function contextWindowSuffix(read: GenerationRead): string | null {
  const settableMax = settableWindowMax(read.generation.context);
  if (settableMax !== undefined) {
    return `default · up to ${formatKnobValue(settableMax)}`;
  }
  return contextLimitSource(read) === "guessed" ? PRESET_ESTIMATED_LIMIT_SUFFIX : null;
}

/** One line per compose axis the connection refuses for this preset, naming why: the deck omits the axis's controls
 *  (D68), so this readout is the one place that says the axis is off. A blocked axis is off because another one refused,
 *  which that axis's own line already names. */
function axisRefusalLines(axes: AxesCarriage): readonly string[] {
  return COMPOSE_AXES.flatMap((axis) => {
    const carriage = axes[axis];
    return carriage.status === "refused" ? [`${COMPOSE_AXIS_LABELS[axis]} off: ${carriage.codes.map((code) => AXIS_REFUSAL_WORDS[code]).join("; ")}`] : [];
  });
}

/** One line per axis that carried with something to say: what the wire is told. The readout previews a preset with no tools,
 *  trailing message or structured output, so no axis gives way to a fallback here. An axis that carried its quiet trait has no line. */
function axisCarriedLines(axes: AxesCarriage): readonly string[] {
  return COMPOSE_AXES.flatMap((axis) => carriedLineOf(axis, axes[axis]));
}

// Generic in the axis, so the trait is read from its own axis's words and a trait renamed on one axis fails `tsc` here.
function carriedLineOf<A extends ComposeAxis>(axis: A, carriage: AxisCarriage<A>): readonly string[] {
  if (carriage.status !== "carried") {
    return [];
  }
  const words = AXIS_TRAIT_WORDS[axis][carriage.trait];
  return words === null ? [] : [axisCarriedLine(axis, words)];
}

// A warning has no id of its own, and two of one code can state different details, so each is keyed by its code and how
// many of that code came before it.
function keyedByCode(warnings: readonly ResolvedWarning[]): readonly { readonly key: string; readonly warning: ResolvedWarning }[] {
  const seen = new Map<string, number>();
  return warnings.map((warning) => {
    const before = seen.get(warning.code) ?? 0;
    seen.set(warning.code, before + 1);
    return { key: `${warning.code}:${before}`, warning };
  });
}

/** Describes the selected readout connection, not which controls its independent Chat editor shows.
 *  The model name comes from the effective read: the capability names neither model nor backend. */
export function CapabilityCard({
  read,
  model,
  axes,
  unsent,
  warnings,
}: {
  readonly read: GenerationRead | undefined;
  /** The samplers this preset states that the route drops: D68 names no value the user did not set. */
  readonly unsent: readonly string[];
  readonly model: string | undefined;
  /** The preset's axes on this connection, as the turn's planners answer them. */
  readonly axes: AxesCarriage;
  /** What the preset's turn on this connection would warn about. */
  readonly warnings: readonly ResolvedWarning[];
}): ReactElement | null {
  if (read === undefined) {
    return null;
  }
  const capability = read.generation;
  const honored = honoredKnobLabels(capability.sampling);
  const modelName = model === undefined ? undefined : modelDisplayName(model);
  return (
    <Section kicker="Capability">
      <Stack gap="tight">
        {/* The DISPLAY name. A self-hosted engine names its model by a long local weights path that would
            wrap this row onto several lines, so the panel states the readable name and leaves the raw
            identifier to Connections, which is its home. */}
        {model === undefined || modelName === undefined ? null : <DatumRow label="Model" value={modelName} />}
        <DatumRow label={PRESET_CONTEXT_LIMIT_NAME} suffix={contextWindowSuffix(read)} value={formatKnobValue(capability.context.window)} />
        {capability.context.maxInputTokens === undefined ? null : (
          <DatumRow
            label={PRESET_READOUT_MAX_INPUT_LABEL}
            suffix={winnerOf(leafAt(read.leaves, ["context", "maxInputTokens"]))?.role === "derivation" ? PRESET_DERIVED_INPUT_SUFFIX : null}
            value={formatKnobValue(capability.context.maxInputTokens)}
          />
        )}
        <DatumRow
          label={PRESET_READOUT_OUTPUT_CAP_LABEL}
          suffix={outputLimitSource(read.leaves) === "guessed" ? PRESET_ESTIMATED_LIMIT_SUFFIX : null}
          value={formatKnobValue(capability.output.maxTokens.max)}
        />
      </Stack>
      {/* What the connection cannot take is not named (D68); a connection that takes no sampler has no line. */}
      {honored.length === 0 ? null : <Text voice="gloss">{`honors ${honored.join(" · ")}`}</Text>}
      {unsent.length === 0 ? null : (
        <Text data-slot="capability-unsent-samplers" voice="gloss">
          {unsentSamplersLine(unsent)}
        </Text>
      )}
      {axisRefusalLines(axes).map((line) => (
        <Text data-slot="capability-axis-refused" key={line} voice="gloss">
          {line}
        </Text>
      ))}
      {axisCarriedLines(axes).map((line) => (
        <Text data-slot="capability-axis-carried" key={line} voice="gloss">
          {line}
        </Text>
      ))}
      {keyedByCode(warnings).map(({ key, warning }) => (
        <Text cap="prose" data-slot="capability-turn-warning" key={key} prose={true} tone="warning" voice="gloss">
          {resolvedWarningText(warning)}
        </Text>
      ))}
    </Section>
  );
}
