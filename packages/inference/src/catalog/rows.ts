// The catalog readers' row facts: stated limits and the modality and window words a list states, each witnessed on the
// warn line when a row states one this reader cannot take. Row-by-row decoding lives in
// `packages/inference/src/backends/wire/list-rows.ts`, beside the backends' own list readers.
import type { ModelRetirement } from "@orb/contracts/inference";
import { modelRetirementSchema } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import { quotedText } from "#backends/http";
import { namedItems, noPriceMarkersLine, refusedLimitsLine, rowName, unknownModalitiesLine, unreadPriceOverridesLine, unservedRowsLine } from "#backends/wire";
import type { ListReportSink } from "#contract";

/** A stated limit: a positive safe integer, else nothing, so a bad list value leaves the limit assumed. */
export const STATED_LIMIT = z.int().positive().nullable().optional().catch(null);

/** A window and output cap as a list states them. An output cap above the window cannot be run, so it states
 *  nothing and the cap stays assumed. */
export function statedLimits(
  window: number | null | undefined,
  output: number | null | undefined,
): { readonly window: number | null; readonly output: number | undefined } {
  const stated = window ?? null;
  const cap = output ?? undefined;
  return { window: stated, output: cap !== undefined && stated !== null && cap > stated ? undefined : cap };
}

/** A flag as a list states it: a value of another shape states nothing and never costs its row. Every reader decodes its
 *  fields this way, so one wrong-typed field leaves that fact assumed and the row's others stand. */
export const STATED_FLAG = z.boolean().optional().catch(undefined);

/** A word as a list states it: a blank or a value of another shape states nothing. */
export const STATED_TEXT = z.string().min(1).optional().catch(undefined);

/** A number as a list states it (a knob's span, a sampler value): a value of another shape states nothing. */
export const STATED_NUMBER = z.number().optional().catch(undefined);

/** A shutdown date as a list spells it: a string, `null` where none is announced, anything else states nothing. */
export const STATED_DATE = z.string().nullable().optional().catch(undefined);

const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/u;

/** The retirement a row announces, or nothing. The day is the date's own leading `YYYY-MM-DD` (a list may state a
 *  full timestamp), and a date that is not a real day states nothing, so a bad value never hides the model. */
export function retirementOf(date: string | null | undefined, successor?: string | null): ModelRetirement | undefined {
  const day = DATE_PREFIX_RE.exec(date ?? "")?.[0];
  const parsed = modelRetirementSchema.safeParse({ date: day, ...(successor === null || successor === undefined || successor === "" ? {} : { successor }) });
  return parsed.success ? parsed.data : undefined;
}

/** A row that states modality words the closed modality tuple lacks. */
export interface UnknownModalities {
  readonly row: string;
  readonly words: readonly string[];
}

/** Report the rows that state a modality the app does not know. The row's other modalities still apply; the unknown
 *  word is dropped, so a model that states one reads as if it stated less and the line says which row and which word. */
export function reportUnknownModalities(sink: ListReportSink, label: string, unknown: readonly UnknownModalities[]): void {
  if (sink.warn === undefined || unknown.length === 0) {
    return;
  }
  sink.warn(
    quotedText(unknownModalitiesLine(label, unknown.length, namedItems(unknown.map((entry) => `${entry.row}: ${entry.words.join(", ")}`))), sink.secrets),
  );
}

/** Report the rows that state a negative price. The router uses it to say "no price" (its auto-routing rows state `-1`),
 *  so each such price reads as unpriced and the line names the row that carried it. */
export function reportNoPriceMarkers(sink: ListReportSink, label: string, rows: readonly string[]): void {
  if (sink.warn === undefined || rows.length === 0) {
    return;
  }
  sink.warn(quotedText(noPriceMarkersLine(label, rows.length, namedItems(rows)), sink.secrets));
}

/** A row that states price overrides this reader does not apply. */
export interface UnreadPriceOverrides {
  readonly row: string;
  readonly count: number;
}

/** Report the rows whose price overrides are read as neither a prompt-length step nor a time-of-day window, so a price
 *  that changes is said to be unread and never mistaken for a flat one. */
export function reportUnreadPriceOverrides(sink: ListReportSink, label: string, unread: readonly UnreadPriceOverrides[]): void {
  if (sink.warn === undefined || unread.length === 0) {
    return;
  }
  sink.warn(quotedText(unreadPriceOverridesLine(label, unread.length, namedItems(unread.map((entry) => `${entry.row}: ${entry.count}`))), sink.secrets));
}

/** Report the rows a list carries that no route of the row can dial: each names only request paths the row declares no
 *  route for, such as a batch-only variant, so it is left out of the list rather than offered as a model that fails. */
export function reportUnservedRows(sink: ListReportSink, label: string, rows: readonly string[]): void {
  if (sink.warn === undefined || rows.length === 0) {
    return;
  }
  sink.warn(quotedText(unservedRowsLine(label, rows.length, namedItems(rows)), sink.secrets));
}

/** The field a limit is stated under, as a key path into one raw row. */
export type LimitField = readonly [string, ...string[]];

function valueAtPath(raw: unknown, path: LimitField): unknown {
  let value: unknown = raw;
  for (const key of path) {
    if (!isPlainObject(value)) {
      return;
    }
    value = value[key];
  }
  return value;
}

/** Each stated limit {@link STATED_LIMIT} refuses, as `row: field`: a value that is present and not a positive safe
 *  integer. An absent or `null` limit states nothing, so it is never named. */
export function refusedLimits(raw: readonly unknown[], fields: readonly LimitField[]): string[] {
  return raw.flatMap((row, index) =>
    fields.flatMap((field) => {
      const value = valueAtPath(row, field);
      return value === undefined || value === null || STATED_LIMIT.safeParse(value).data !== null ? [] : [`${rowName(row, index)}: ${field.join(".")}`];
    }),
  );
}

/** Each row whose output cap is a valid limit above its own valid window, as `row: <output field>`: the cap cannot be run,
 *  so {@link statedLimits} drops it. A limit {@link refusedLimits} names is never named here. */
export function overWindowCaps(raw: readonly unknown[], window: LimitField, output: LimitField): string[] {
  return raw.flatMap((row, index) => {
    const stated = STATED_LIMIT.safeParse(valueAtPath(row, window)).data;
    const cap = STATED_LIMIT.safeParse(valueAtPath(row, output)).data;
    return stated !== null && stated !== undefined && cap !== null && cap !== undefined && cap > stated ? [`${rowName(row, index)}: ${output.join(".")}`] : [];
  });
}

/** Report the limits a list stated that read as assumed: a value that is not a positive whole number, or an output cap
 *  above its own window. The row still lists; only the named limit is dropped. */
export function reportRefusedLimits(sink: ListReportSink, label: string, refused: readonly string[]): void {
  if (sink.warn === undefined || refused.length === 0) {
    return;
  }
  sink.warn(quotedText(refusedLimitsLine(label, refused.length, namedItems(refused)), sink.secrets));
}
