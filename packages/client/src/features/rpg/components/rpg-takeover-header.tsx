// The takeover HEADER BAND (THE WAYSTONE) — the signature composite where
// OSRS puts the world orb: the 24h-dial + sky-disc waystone (kit `<Waystone>`, aria-hidden), the location
// column (location · `day N · <time> · <weather>` · the cues row), then the satellite row — up to 3 pool-orb
// `<RingGauge>`s + the honest `<CoinFigure>` wallet disc (a max-less quantity never wears an arc).
// Every datum on the composite is decoration; the band's TEXT lines carry it all (tracker-kit a11y model).
//
// Nullable-honesty: a null ambient clock ⇒ the unset waystone (neutral ring, no marker, dim sky)
// and the band text says the story hasn't set the scene yet. Weather needs no resolution step: `weather.type`
// is already the stone's CLOSED vocabulary (`@orb/kit/weather` — one axis, model-bound at the wire), while the
// band text shows the model's free `weather.label` when it wrote one, and the stated temperature beside it.
// SATELLITE ELIGIBILITY — the rule, stated. It is SHAPE FOLLOWS THE DATUM, not "which plane the number came from": the server
// hands the band exactly the trackers the HOST PINNED (`trackerOrbs`, envelope-capped there — the one
// derivation home), and this composition picks each one's FIGURE from whether it has a ceiling. A ceilinged
// pool is an ARC (`RingGauge` — the arc means value/max); a max-less quantity is a DISC (`CoinFigure`), the
// same grammar the wallet already wears, because "a max-less quantity wearing an arc would be a lie of
// shape" (`max ?? value` would draw a permanently-full ring for a tracker that has no full). A poolless
// tracker (Grit) is a disc, not a missing orb; the wallet (Gold) is a disc for the same reason, not an exception.
// The band stays the GLANCE and the character list/sheet stay the READING: the same numbers appear in both because
// the band is persistent chrome across all seven tabs while a character row is one tab's body (the OSRS orb
// idiom the design set is built on). The design pins the orb's own text ("label + `value/max` text beneath —
// text is the datum"), so the band does not drop its readout to de-duplicate against a body it cannot see.
// Orb color rides the ONE `resolveTrackerColor` derivation (`def.color ?? trackColor(ordinal)` — the owner
// free-hex ruling): the orb label joins back to the defining actor's `poolDefs` row for its picked color.
// The cues row = freshness (the EFFECTIVE delivery, honest) + the host-only `veiledCue` slot (the band's
// crown-gold "N veiled" count, supplied by the band host off `rpg.revealHidden`) + the read-only pill.

import type { RpgClockTime, RpgDateMode, RpgEffectiveDelivery, RpgTrackerOrb, RpgTrackerView } from "@orb/contracts/rpg";
import { clockTimeOfDay, rpgWeatherTemperatureText, rpgWeatherText } from "@orb/contracts/rpg";
import { NO_VALUE } from "@orb/kit/strings";
import { Badge } from "@orb/ui/badge";
import { HintTrigger } from "@orb/ui/hint-trigger";
import { Icon, Lock } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Waystone } from "@orb/ui/meter";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { RPG_READ_ONLY_LABEL } from "../lib/rpg-names.ts";
import { RpgFreshnessIndicator } from "./rpg-freshness-indicator.tsx";
import { RpgSatelliteRow } from "./rpg-satellite-row.tsx";

// The band renders the SERVER-derived orb set (satellites): the host's PINNED trackers, envelope-capped
// SERVER-SIDE (`trackerOrbs`, and each orb carries its own host-picked color). The client renders them all — no second cap (a client
// slice would silently drop a pinned orb the host asked for, the orb-pinning bug).
// Narrated context may yield width, but state is the text counterpart of the Waystone and stays readable.
function whenParts(ambient: NonNullable<RpgTrackerView["ambient"]>, dateMode: RpgDateMode): { readonly context: string; readonly state: string } {
  const context: string[] = [];
  const state: string[] = [];
  // A clock can carry a day with NO time (the story never stated an hour, or the host cleared it), so the
  // label and the counter are pushed independently — a `day 4` scene must not lose its counter just because
  // nobody has said whether it is morning.
  const label = clockTimeOfDay(ambient.clock);
  if (dateMode === "narrated") {
    if (ambient.calendarDate !== null) {
      context.push(ambient.calendarDate);
    }
    if (label !== null) {
      state.push(label);
    }
  } else if (ambient.clock !== null) {
    context.push(`day ${ambient.clock.day}`);
    if (label !== null) {
      state.push(label);
    }
  } else if (ambient.calendarDate !== null) {
    context.push(ambient.calendarDate);
  }
  // The numeric hour the Waystone actually draws from (side-eye F17): the stone points at 21:40 while the
  // text said only "night", so the picture carried a datum the text didn't. TEXT IS THE DATUM — it has to be
  // a superset of the decoration, never the other way round. A time-less clock draws no hand, so there is no
  // decoration to be a superset of and the reading is omitted rather than printed as `--:--`.
  const reading = clockTime(ambient.clock);
  if (reading !== null) {
    state.push(reading);
  }
  if (ambient.weather !== null) {
    // The model's own phrasing when it wrote one ("torrential sleet"), else the canonical type — the band
    // TEXT is the datum, the stone's sky is the decoration bound to `weather.type`.
    state.push(rpgWeatherText(ambient.weather));
    if (ambient.weather.temperatureC !== null) {
      state.push(rpgWeatherTemperatureText(ambient.weather.temperatureC));
    }
  }
  return { context: context.join(" · "), state: state.join(" · ") };
}

/** The stored clock as a plain 24h reading (`21:40`) — the same number the stone's hand points at, or `null`
 *  when the clock carries a day but no time (the stone draws no hand either). An hour with no minute renders
 *  the minute as the em-dash arm (`21:—`, the `StatCell` unset-reading precedent) rather than synthesizing
 *  `:00` — a minute this sparse omitted is absent, not midnight past the hour. */
function clockTime(clock: RpgClockTime | null): string | null {
  if (clock === null || clock.hour === null) {
    return null;
  }
  const minute = clock.minute === null ? NO_VALUE : String(clock.minute).padStart(2, "0");
  return `${String(clock.hour).padStart(2, "0")}:${minute}`;
}

/** What the STONE is handed — the hour/minute pair, or `null` when there is no time to draw. A clock with a
 *  day but no hour takes the Waystone's EXISTING time-less treatment rather than a substituted midnight,
 *  which would paint a night sky over a story that never said it was night. */
function stoneClockOf(clock: RpgClockTime | null): { readonly hour: number; readonly minute: number } | null {
  if (clock === null || clock.hour === null) {
    return null;
  }
  return { hour: clock.hour, minute: clock.minute ?? 0 };
}

export interface RpgTakeoverHeaderProps {
  /** Does the game tab's BODY hold the satellite row right now? Then the band does not. */
  readonly satellitesInBody: boolean;
  readonly ambient: RpgTrackerView["ambient"];
  readonly actors: RpgTrackerView["actors"];
  readonly trackerOrbs: readonly RpgTrackerOrb[];
  readonly viewerUserId: string;
  readonly trackersReadOnly: boolean;
  /** The room's EFFECTIVE state delivery — drives the freshness indicator's honest posture (the
   *  ruling). NOT the raw `extractionMode` knob: a folded game that cannot fold must not read "Live". */
  readonly delivery: RpgEffectiveDelivery;
  /** The #9 ambient-date mode — `narrated` leads with the date string (no day counter); `structured` keeps it. */
  readonly dateMode: RpgDateMode;
  /** Reliable-mode transient: a character turn is live, so this beat's extraction hasn't flushed yet. */
  readonly freshnessPending: boolean;
  /** The host-only "N veiled" cue for the cues row (crown gold; the doorway to Status → Veiled).
   *  Supplied by the band host (it owns the host gate + the reveal read); `null`/absent ⇒ nothing. */
  readonly veiledCue?: ReactNode;
}

function BandDateLine({ context }: { readonly context: string }): ReactElement {
  return (
    <Text as="span" ink="muted" voice="datum" cap="fit" clamp={2} wrap="word" data-slot="rpg-band-when-context">
      {context}
    </Text>
  );
}

/** The date line in the game tab's body, where it rides at the large type scale (`satellitesInBody`) in place of the band. */
export function RpgBandDate({ ambient, dateMode }: { readonly ambient: RpgTrackerView["ambient"]; readonly dateMode: RpgDateMode }): ReactElement | null {
  const { context } = ambient === null ? { context: "" } : whenParts(ambient, dateMode);
  return context === "" ? null : <BandDateLine context={context} />;
}

function BandWhen({ when, dateInBody }: { readonly when: ReturnType<typeof whenParts>; readonly dateInBody: boolean }): ReactElement | null {
  const context = dateInBody ? "" : when.context;
  if (context === "" && when.state === "") {
    return null;
  }
  return (
    <Stack gap="field" minWidth="shrinks" data-slot="rpg-band-when">
      {context === "" ? null : <BandDateLine context={context} />}
      {when.state === "" ? null : (
        <Text as="span" ink="muted" voice="datum" cap="fit" clamp={2} wrap="word" data-slot="rpg-band-when-state">
          {when.state}
        </Text>
      )}
    </Stack>
  );
}

function isAmbientUnset(location: string, when: ReturnType<typeof whenParts>): boolean {
  return location === "" && when.context === "" && when.state === "";
}

/** The waystone band — the signature composite + the text lines that carry its data.
 *
 *  TWO ARRANGEMENTS, ONE ANATOMY (F6 defect 4's second half). With an ambient set, this is the
 *  panel's signature composite and it is not the problem: stone + location + when-line + cues, then the
 *  satellite row beneath. With NO ambient set — no location, no clock, no date, no weather, the exact state
 *  F6 measured at 138px, 68% of the pane's chrome — every one of those lines is a blank, and the band was
 *  spending the pane's vertical budget on the word "No". The COMPRESSED form is one slim row: the unset copy
 *  on a single line and the cues + satellites inline beside the stone instead of stacked below it. The stone
 *  takes the smallest display step on its OWN — an unset stone has no layers to carry, so `variants.ts` derives that from
 *  `clock === null` rather than taking a flag from here. (An earlier sketch had a `compact` prop; the
 *  ESLint layout-attribute restrictions / D42-D43 ban exactly that shape, and deriving it is what that flag was
 *  reaching for anyway.)
 *
 *  The cues and the satellites are built ONCE and placed by the arm, so the two forms cannot drift into two
 *  different bands — only the arrangement forks, which is the same discipline the HUD applies to the pane. */
export function RpgTakeoverHeader({
  satellitesInBody,
  ambient,
  actors,
  trackerOrbs,
  viewerUserId,
  trackersReadOnly,
  delivery,
  dateMode,
  freshnessPending,
  veiledCue,
}: RpgTakeoverHeaderProps): ReactElement {
  const stoneClock = stoneClockOf(ambient?.clock ?? null);
  const when = ambient === null ? { context: "", state: "" } : whenParts(ambient, dateMode);
  const location = ambient?.location ?? "";
  // THE COMPRESSED ARM'S CONDITION: nothing to read. The two when groups cover date + clock + weather, so
  // an empty location AND empty when groups are exactly "no ambient set" — the same absence
  // the copy below states, derived from the rendered text rather than re-walking the ambient shape.
  const ambientUnset = isAmbientUnset(location, when);

  const cues = (
    <>
      <RpgFreshnessIndicator delivery={delivery} pending={freshnessPending} />
      {veiledCue}
      {trackersReadOnly ? (
        <>
          <Badge size="sm">
            <Icon icon={Lock} size="xs" />
            <Text as="span" voice="gloss" ink="inherit">
              {RPG_READ_ONLY_LABEL}
            </Text>
          </Badge>
          <HintTrigger className="" hint="This model can't update trackers. They still steer the story; edit them by hand." subject="Read-only trackers" />
        </>
      ) : null}
    </>
  );

  // THE SATELLITE ROW HAS TWO POSSIBLE HOMES, AND THE BAND IS ONLY ONE OF THEM (an owner ruling). At a large type scale the row leaves this band for the game tab's own scroll region
  // (`rpg-game-tab-body.tsx`), and the date line goes with it; `satellitesInBody` is the ONE derivation of which home it is in
  // (`use-rpg-context-state.ts`), so the two mounts can never both render it or both drop it. The row
  // itself, its coarse drop and its no-wrap ruling all live in `rpg-satellite-row.tsx`.
  const satellites = satellitesInBody ? null : <RpgSatelliteRow trackerOrbs={trackerOrbs} actors={actors} viewerUserId={viewerUserId} />;

  const stone = (
    <Waystone
      // The stone reads the HOUR continuously (its sky interpolates and its sun/moon walks a real arc);
      // the `clockTimeOfDay` label above is the TEXT half of the same datum, never a second source of truth.
      clock={stoneClock}
      // Already canonical: `weather.type` IS the Waystone's closed vocabulary (one axis, homed in
      // `@orb/kit/weather`) — there is no binning step left to get wrong.
      weather={ambient?.weather?.type ?? null}
      className="shrink-0"
    />
  );

  if (ambientUnset) {
    return (
      <Row gap="block" align="center" wrap={true} data-slot="rpg-takeover-header">
        {stone}
        <Stack gap="field" minWidth="shrinks" floor="title" grow={true} cap="fit">
          {/* The absence, in the GLOSS voice — it explains, it is not a datum, and the compressed row is
              exactly where a 13px "No" was buying nothing (the four-voice grammar). */}
          <Text as="span" voice="gloss" truncate={true}>
            No ambient set: the story fills it.
          </Text>
          {/* Cues and satellites share one wrapping row BESIDE the stone: with nothing to read above them
              they fit in the stone's own height, which is what makes the band a single row. */}
          <Row gap="row" align="center" wrap={true}>
            {cues}
            {satellites}
          </Row>
        </Stack>
      </Row>
    );
  }

  return (
    <Stack gap="block" data-slot="rpg-takeover-header">
      <Row gap="block" align="center" wrap={true}>
        {stone}
        <Stack gap="field" minWidth="shrinks" floor="title" grow={true} cap="fit">
          {/* A clock or a date WITHOUT a place: honest about which half is missing. "No ambient set" is the
              COMPRESSED arm's copy and would be a lie here — the when-line right below it is ambient. The room's
              NAME lives in the center header, never in this band; this line is the scene's place, in the
              `label` voice (foreground ink) one step above the `datum` WHEN-lines, with two lines before it clips. */}
          <Text as="span" voice="label" clamp={2}>
            {location || "No location set"}
          </Text>
          <BandWhen when={when} dateInBody={satellitesInBody} />
          <Row gap="field" align="center" wrap={true}>
            {cues}
          </Row>
        </Stack>
      </Row>

      {satellites}
    </Stack>
  );
}
