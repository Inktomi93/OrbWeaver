// A model list is decoded ROW BY ROW: an entry the schema cannot read costs that entry, never the list, so a
// vendor adding or retiring a field degrades a catalogue instead of emptying it. The skipped rows are reported
// through the warn sink a partial list already uses: one line naming how many of how many, and why each.
import { isPlainObject } from "@orb/kit/guards";
import type { ZodType } from "zod";

/** A list's rows as the schema read them, and a line per row it could not. */
interface DecodedRows<T> {
  readonly rows: T[];
  readonly skipped: string[];
}

/** The keys a row is named by in its skip line: OpenRouter's `id`, Google's `name`. */
const ROW_NAME_KEYS = ["id", "name"] as const;
/** How many row reasons one warning names; a list broken whole still states its count. */
const SKIP_REASONS_SHOWN = 3;

function rowName(raw: unknown, index: number): string {
  if (isPlainObject(raw)) {
    for (const key of ROW_NAME_KEYS) {
      const value = raw[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value;
      }
    }
  }
  return `row ${index + 1}`;
}

/** Decode each row alone: a row the schema cannot read is skipped with its reason, and its neighbours survive. */
export function decodeRows<T>(raw: readonly unknown[], schema: ZodType<T>): DecodedRows<T> {
  const rows: T[] = [];
  const skipped: string[] = [];
  for (const [index, row] of raw.entries()) {
    const parsed = schema.safeParse(row);
    if (parsed.success) {
      rows.push(parsed.data);
      continue;
    }
    const reason = parsed.error.issues.map((issue) => (issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`)).join(", ");
    skipped.push(`${rowName(row, index)}: ${reason}`);
  }
  return { rows, skipped };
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

/** Report the rows whose price overrides are not read as a prompt-length step (a time-of-day window, or no threshold),
 *  so a price that changes by the clock is said to be unread and never mistaken for a flat one. */
export function reportUnreadPriceOverrides(warn: ((message: string) => void) | undefined, label: string, unread: readonly UnreadPriceOverrides[]): void {
  if (warn === undefined || unread.length === 0) {
    return;
  }
  const shown = unread.slice(0, SKIP_REASONS_SHOWN);
  const hidden = unread.length - shown.length;
  warn(
    `inference: ${label}: ${unread.length} rows state a price override that is not a prompt-length step, so the price reads flat — ${shown.map((entry) => `${entry.row}: ${entry.count}`).join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}

/** Report one list's skips: how many of how many rows the schema could not read, and why each. */
export function reportSkipped(warn: ((message: string) => void) | undefined, label: string, total: number, skipped: readonly string[]): void {
  if (warn === undefined || skipped.length === 0) {
    return;
  }
  const shown = skipped.slice(0, SKIP_REASONS_SHOWN);
  const hidden = skipped.length - shown.length;
  warn(
    `inference: ${label}: skipped ${skipped.length} of ${total} rows the schema cannot read — ${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`,
  );
}
