// The viewer-calendar folds behind the Insights time charts: the server ships UTC quarter-hour buckets, and these
// place each bucket on the viewer's calendar through the time seam's `calendarPosition`, then shape days, weekdays,
// hours, rhythm and month-over-month momentum. Pure, so every timezone case is unit-testable with an injected zone.

import type { TokenProvenance } from "@orb/contracts/chat";
import { combineTokenProvenance } from "@orb/contracts/chat";
import type { ActivityBucket, CharacterRowIdentity, MomentumBucket } from "@orb/contracts/stats";
import type { CharacterId } from "@orb/kit/ids";
import type { CalendarMonth, CalendarPosition } from "@orb/kit/time";
import { groupByCalendarMonth, MS_PER_DAY, MS_PER_HOUR } from "@orb/kit/time";
import { WEEKDAY_LABELS } from "./analytics-view-model.ts";

const HOURS_PER_DAY = 24;
// A local day lasts at least 23 hours, so stepping this far never skips one.
const CALENDAR_STEP_HOURS = 6;
const CALENDAR_STEP_MS = CALENDAR_STEP_HOURS * MS_PER_HOUR;

/** One viewer-local calendar day of the activity timeline. */
export interface LocalDay {
  readonly day: string;
  /** The day's first bucket start: an instant on this local day, so the time seam can name the day. */
  readonly start: number;
  readonly assistantTurns: number;
  /** `null` when no bucket that day recorded input usage — absent accounting, never a measured zero. */
  readonly tokensIn: number | null;
  readonly tokensInProvenance: TokenProvenance;
  /** `null` when no bucket that day recorded output usage. */
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
  /** `null` when no bucket that day recorded a cost. */
  readonly costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` exactly when `costUsd` is. */
  readonly estimatedCostUsd: number | null;
  /** Turns exchanged plus chats opened: the rhythm figures' and weekday bars' definition of activity. */
  readonly activity: number;
  /** Some bucket that day holds a message with an approximate date. */
  readonly approx: boolean;
}

/** The activity timeline folded onto the viewer's calendar. */
export interface LocalTimeline {
  /** Days with any recorded bucket, ascending. */
  readonly days: readonly LocalDay[];
  /** Every calendar day from the first recorded day to the last, ascending: the one day axis the daily charts share,
   *  so a day lines up across them and a day with no bucket stands as a gap ({@link emptyDay}). */
  readonly calendar: readonly LocalDay[];
  /** Activity per weekday, Sun..Sat. */
  readonly weekdayActivity: readonly number[];
  /** Turns per (weekday, hour), Sun..Sat × 00..23 — system rows are not turns a reader exchanged. */
  readonly weekHourTurns: readonly (readonly number[])[];
  readonly peak: { readonly dayOfWeek: number; readonly hour: number; readonly count: number } | null;
  /** Some day holds a message with an approximate date, so every figure folded from the timeline counts it. */
  readonly approx: boolean;
}

/** Fold the server's UTC quarter-hour timeline into the viewer's days, weekdays and hours. `position` is
 *  the time seam's `calendarPosition`: a quarter-hour bucket never straddles a local hour in any zone, so
 *  placing a bucket by its start instant is exact. Buckets arrive ascending, so days come out ascending. */
export function localTimeline(
  buckets: readonly Pick<
    ActivityBucket,
    | "bucketStart"
    | "chatsCreated"
    | "userTurns"
    | "assistantTurns"
    | "tokensIn"
    | "tokensInProvenance"
    | "tokensOut"
    | "tokensOutProvenance"
    | "costUsd"
    | "estimatedCostUsd"
    | "messageDatesApprox"
  >[],
  position: (epochMs: number) => CalendarPosition,
): LocalTimeline {
  const days = new Map<string, LocalDay>();
  const weekdayActivity = WEEKDAY_LABELS.map(() => 0);
  const weekHourTurns = WEEKDAY_LABELS.map(() => Array.from({ length: HOURS_PER_DAY }, () => 0));
  for (const bucket of buckets) {
    const at = position(bucket.bucketStart);
    const turns = bucket.userTurns + bucket.assistantTurns;
    const activity = turns + bucket.chatsCreated;
    days.set(at.day, addBucketToDay(days.get(at.day), at.day, bucket, activity));
    weekdayActivity[at.weekday] = (weekdayActivity[at.weekday] ?? 0) + activity;
    const row = weekHourTurns[at.weekday];
    if (row !== undefined) {
      row[at.hour] = (row[at.hour] ?? 0) + turns;
    }
  }
  const folded = [...days.values()];
  return {
    days: folded,
    calendar: calendarOf(days, position),
    weekdayActivity,
    weekHourTurns,
    peak: peakCell(weekHourTurns),
    approx: folded.some((day) => day.approx),
  };
}

/** A calendar day no bucket fell on: nothing recorded, so every count and cost is `null` and no chart draws a bar. */
function emptyDay(day: string, start: number): LocalDay {
  return {
    day,
    start,
    assistantTurns: 0,
    tokensIn: null,
    tokensInProvenance: "unrecorded",
    tokensOut: null,
    tokensOutProvenance: "unrecorded",
    costUsd: null,
    estimatedCostUsd: null,
    activity: 0,
    approx: false,
  };
}

// Walks the instants from the first recorded day's start to the last's, naming each instant's day through the same
// `position` the buckets were placed by, so a filled day and its label never disagree, across a DST change included.
function calendarOf(days: ReadonlyMap<string, LocalDay>, position: (epochMs: number) => CalendarPosition): LocalDay[] {
  const recorded = [...days.values()];
  const first = recorded[0];
  const last = recorded.at(-1);
  if (first === undefined || last === undefined) {
    return [];
  }
  const calendar: LocalDay[] = [];
  for (let at = first.start; at < last.start; at += CALENDAR_STEP_MS) {
    const day = position(at).day;
    if (calendar.at(-1)?.day !== day) {
      calendar.push(days.get(day) ?? emptyDay(day, at));
    }
  }
  if (calendar.at(-1)?.day !== last.day) {
    calendar.push(last);
  }
  return calendar;
}

function addBucketToDay(
  prior: LocalDay | undefined,
  day: string,
  bucket: Pick<
    ActivityBucket,
    | "bucketStart"
    | "assistantTurns"
    | "tokensIn"
    | "tokensInProvenance"
    | "tokensOut"
    | "tokensOutProvenance"
    | "costUsd"
    | "estimatedCostUsd"
    | "messageDatesApprox"
  >,
  activity: number,
): LocalDay {
  if (prior === undefined) {
    return {
      day,
      start: bucket.bucketStart,
      assistantTurns: bucket.assistantTurns,
      tokensIn: bucket.tokensIn,
      tokensInProvenance: bucket.tokensInProvenance,
      tokensOut: bucket.tokensOut,
      tokensOutProvenance: bucket.tokensOutProvenance,
      costUsd: bucket.costUsd,
      estimatedCostUsd: bucket.estimatedCostUsd,
      activity,
      approx: bucket.messageDatesApprox,
    };
  }
  return {
    day,
    start: prior.start,
    assistantTurns: prior.assistantTurns + bucket.assistantTurns,
    tokensIn: recordedSum(prior.tokensIn, bucket.tokensIn),
    tokensInProvenance: combineTokenProvenance(prior.tokensInProvenance, bucket.tokensInProvenance),
    tokensOut: recordedSum(prior.tokensOut, bucket.tokensOut),
    tokensOutProvenance: combineTokenProvenance(prior.tokensOutProvenance, bucket.tokensOutProvenance),
    costUsd: recordedSum(prior.costUsd, bucket.costUsd),
    estimatedCostUsd: dayEstimatedShare(prior, bucket),
    activity: prior.activity + activity,
    approx: prior.approx || bucket.messageDatesApprox,
  };
}

// A day's estimated share is unknown once any bucket holds a recorded cost with no record of its share (a rollup that
// predates the share): the known buckets' shares alone would read as the whole day's.
function dayEstimatedShare(prior: Pick<LocalDay, "costUsd" | "estimatedCostUsd">, bucket: Pick<ActivityBucket, "costUsd" | "estimatedCostUsd">): number | null {
  const unknown = (part: Pick<LocalDay, "costUsd" | "estimatedCostUsd">): boolean => part.costUsd !== null && part.estimatedCostUsd === null;
  return unknown(prior) || unknown(bucket) ? null : recordedSum(prior.estimatedCostUsd, bucket.estimatedCostUsd);
}

// A day's count is known once any of its buckets recorded one; an unrecorded bucket adds nothing.
function recordedSum(prior: number | null, next: number | null): number | null {
  return next === null ? prior : (prior ?? 0) + next;
}

function peakCell(matrix: readonly (readonly number[])[]): LocalTimeline["peak"] {
  let peak: LocalTimeline["peak"] = null;
  matrix.forEach((row, dayOfWeek) => {
    row.forEach((count, hour) => {
      if (count > 0 && (peak === null || count > peak.count)) {
        peak = { dayOfWeek, hour, count };
      }
    });
  });
  return peak;
}

/** The rhythm figures over the viewer's days. */
export interface Rhythm {
  readonly activeDays: number;
  readonly longestStreakDays: number;
  readonly busiestDay: { readonly start: number; readonly count: number; readonly approx: boolean } | null;
}

/** Active days, the longest run of consecutive active days, and the busiest day (the first, on a tie). */
export function rhythmOf(days: readonly LocalDay[]): Rhythm {
  const active = days.filter((day) => day.activity > 0);
  let busiestDay: Rhythm["busiestDay"] = null;
  let longestStreakDays = 0;
  let streak = 0;
  let previous: number | null = null;
  for (const day of active) {
    if (busiestDay === null || day.activity > busiestDay.count) {
      busiestDay = { start: day.start, count: day.activity, approx: day.approx };
    }
    // A calendar day's ordinal: the local date read as a UTC midnight, so a DST day still steps by one.
    const ordinal = Date.parse(`${day.day}T00:00:00Z`) / MS_PER_DAY;
    streak = previous !== null && ordinal - previous === 1 ? streak + 1 : 1;
    longestStreakDays = Math.max(longestStreakDays, streak);
    previous = ordinal;
  }
  return { activeDays: active.length, longestStreakDays, busiestDay };
}

/** One character's swing in replies between the two compared months, with what tells its name apart. */
interface MomentumRow extends Readonly<CharacterRowIdentity> {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly delta: number;
}

/** Rising and falling characters between the viewer's two most recent months with replies. */
export interface LocalMomentum {
  /** `null` when fewer than two months have replies. */
  readonly latest: CalendarMonth | null;
  readonly prev: CalendarMonth | null;
  readonly rising: readonly MomentumRow[];
  readonly falling: readonly MomentumRow[];
}

/** How many characters each momentum column lists. */
const MOMENTUM_LIMIT = 10;

/** Fold the per-character UTC quarter-hour reply timeline into the viewer's months and rank the swing
 *  between the two most recent months with replies. Anchored to the data's months, not to wall-clock now,
 *  so a quiet current month does not read as everything falling. */
export function localMomentum(buckets: readonly MomentumBucket[], position: (epochMs: number) => CalendarPosition): LocalMomentum {
  const ordered = groupByCalendarMonth(buckets, (bucket) => bucket.bucketStart, position);
  const latest = ordered.at(-1);
  const prev = ordered.at(-2);
  if (latest === undefined || prev === undefined) {
    return { latest: null, prev: null, rising: [], falling: [] };
  }
  const identities = new Map<CharacterId, Pick<MomentumBucket, "name" | "handle" | "nameIsAmbiguous">>();
  const repliesBy = (monthBuckets: typeof latest.rows): Map<CharacterId, number> => {
    const perCharacter = new Map<CharacterId, number>();
    for (const bucket of monthBuckets) {
      perCharacter.set(bucket.characterId, (perCharacter.get(bucket.characterId) ?? 0) + bucket.replies);
      identities.set(bucket.characterId, { name: bucket.name, handle: bucket.handle, nameIsAmbiguous: bucket.nameIsAmbiguous });
    }
    return perCharacter;
  };
  const current = repliesBy(latest.rows);
  const before = repliesBy(prev.rows);
  // Every id below came from a bucket, so each has its identity.
  const rows = [...identities].map(([characterId, identity]): MomentumRow => {
    const now = current.get(characterId) ?? 0;
    const then = before.get(characterId) ?? 0;
    return { characterId, ...identity, delta: now - then };
  });
  return {
    latest: latest.month,
    prev: prev.month,
    rising: rows
      .filter((row) => row.delta > 0)
      .toSorted((a, b) => b.delta - a.delta)
      .slice(0, MOMENTUM_LIMIT),
    falling: rows
      .filter((row) => row.delta < 0)
      .toSorted((a, b) => a.delta - b.delta)
      .slice(0, MOMENTUM_LIMIT),
  };
}
