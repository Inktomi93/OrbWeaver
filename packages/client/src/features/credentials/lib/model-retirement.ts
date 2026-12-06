// A model's announced shutdown as the picker and the connection list word it. The vendor states a UTC day; the viewer
// reads it as that calendar date in their own locale, and a day already reached reads as retired, never as a
// "Retires <past day>". The clock and the date formatter are injected, so a case holds both still.

import type { ModelRetirement } from "@orb/contracts/inference";
import type { TimeLib } from "@orb/kit/time";
import { isoToMs, wallClockToMs } from "@orb/kit/time";
import { viewerTimeZone } from "#lib";
import { MODEL_RETIRED_LABEL, MODEL_RETIRES_LABEL, MODEL_SUCCESSOR_LABEL } from "./credentials-names.ts";

const DAY_RE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const MIDDAY_HOUR = 12;

/** The viewer's calendar date for the vendor's day. Noon keeps the printed date on that day in every zone. */
function dayShownTo(date: string, format: TimeLib["formatDate"]): string {
  const { year, month, day } = DAY_RE.exec(date)?.groups ?? {};
  const noon =
    year === undefined || month === undefined || day === undefined
      ? null
      : wallClockToMs({ year: Number(year), month: Number(month), day: Number(day), hour: MIDDAY_HOUR, minute: 0, second: 0 }, viewerTimeZone());
  return noon === null ? date : format(noon);
}

export interface RetirementWords {
  /** "Retires <date>", or "Retired <date>" once the day has been reached. */
  readonly headline: string;
  /** "Use instead: <model>" where the list names a successor. */
  readonly successor: string | null;
}

export function retirementWords(retirement: ModelRetirement, time: Pick<TimeLib, "now" | "formatDate">): RetirementWords {
  const reached = isoToMs(retirement.date);
  const label = reached !== null && reached <= time.now() ? MODEL_RETIRED_LABEL : MODEL_RETIRES_LABEL;
  return {
    headline: `${label} ${dayShownTo(retirement.date, time.formatDate)}`,
    successor: retirement.successor === undefined ? null : `${MODEL_SUCCESSOR_LABEL} ${retirement.successor}`,
  };
}

/** The sentence under the picked model: the headline, then the successor where there is one. */
export function retirementNoticeOf(retirement: ModelRetirement, time: Pick<TimeLib, "now" | "formatDate">): string {
  const { headline, successor } = retirementWords(retirement, time);
  return successor === null ? `${headline}.` : `${headline}. ${successor}`;
}
