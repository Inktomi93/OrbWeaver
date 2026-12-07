// The catalog readers' row facts: stated limits and the modality and window words a list states, each witnessed on the
// warn line when a row states one this reader cannot take. Row-by-row decoding lives in
// `packages/inference/src/backends/wire/list-rows.ts`, beside the backends' own list readers.
import type { ModelRetirement } from "@orb/contracts/inference";
import { modelRetirementSchema } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import { rowName, SKIP_REASONS_SHOWN } from "../backends/wire/list-rows.ts";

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
export function reportUnknownModalities(warn: ((message: string) => void) | undefined, label: string, unknown: readonly UnknownModalities[]): void {
  if (warn === undefined || unknown.length === 0) {
    return;
  }
  const shown = unknown.slice(0, SKIP_REASONS_SHOWN);
  const hidden = unknown.length - shown.length;
  warn(
    `inference: ${label}: ${unknown.length} rows state a modality the app does not know and ignores — ${shown.map((entry) => `${entry.row}: ${entry.words.join(", ")}`).join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}

/** Report the rows that state a negative price. The router uses it to say "no price" (its auto-routing rows state `-1`),
 *  so each such price reads as unpriced and the line names the row that carried it. */
export function reportNoPriceMarkers(warn: ((message: string) => void) | undefined, label: string, rows: readonly string[]): void {
  if (warn === undefined || rows.length === 0) {
    return;
  }
  const shown = rows.slice(0, SKIP_REASONS_SHOWN);
  const hidden = rows.length - shown.length;
  warn(
    `inference: ${label}: ${rows.length} rows state a negative price, the router's no-price marker, so they read as unpriced — ${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}

/** A row that states price overrides this reader does not apply. */
export interface UnreadPriceOverrides {
  readonly row: string;
  readonly count: number;
}

/** Report the rows whose price overrides are read as neither a prompt-length step nor a time-of-day window, so a price
 *  that changes is said to be unread and never mistaken for a flat one. */
export function reportUnreadPriceOverrides(warn: ((message: string) => void) | undefined, label: string, unread: readonly UnreadPriceOverrides[]): void {
  if (warn === undefined || unread.length === 0) {
    return;
  }
  const shown = unread.slice(0, SKIP_REASONS_SHOWN);
  const hidden = unread.length - shown.length;
  warn(
    `inference: ${label}: ${unread.length} rows state a price override that is neither a prompt-length step nor a time window, so the price reads without it — ${shown.map((entry) => `${entry.row}: ${entry.count}`).join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}

/** Report the rows a list carries that no route of the row can dial: each names only request paths the row declares no
 *  route for, such as a batch-only variant, so it is left out of the list rather than offered as a model that fails. */
export function reportUnservedRows(warn: ((message: string) => void) | undefined, label: string, rows: readonly string[]): void {
  if (warn === undefined || rows.length === 0) {
    return;
  }
  const shown = rows.slice(0, SKIP_REASONS_SHOWN);
  const hidden = rows.length - shown.length;
  warn(
    `inference: ${label}: left out ${rows.length} rows served on no route this provider dials — ${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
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

/** Report the limits a list stated that read as assumed: a value that is not a positive whole number, or an output cap
 *  above its own window. The row still lists; only the named limit is dropped. */
export function reportRefusedLimits(warn: ((message: string) => void) | undefined, label: string, refused: readonly string[]): void {
  if (warn === undefined || refused.length === 0) {
    return;
  }
  const shown = refused.slice(0, SKIP_REASONS_SHOWN);
  const hidden = refused.length - shown.length;
  warn(
    `inference: ${label}: ${refused.length} stated limits are not a positive whole number within the window, so each reads as assumed — ${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}
