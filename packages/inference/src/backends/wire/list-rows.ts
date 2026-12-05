// A model list is decoded ROW BY ROW: an entry the schema cannot read costs that entry, never the list, so a vendor adding
// or retiring a field degrades a catalogue instead of emptying it. The skipped rows are reported through the warn sink a
// partial list already uses: one line naming how many of how many, and why each. It sits in the wire tier because the
// backends' own list readers (the agent-sdk daemon catalog) decode rows the same way the catalog readers do.
import { isPlainObject } from "@orb/kit/guards";
import type { ZodType } from "zod";

/** A list's rows as the schema read them, and a line per row it could not. */
interface DecodedRows<T> {
  readonly rows: T[];
  readonly skipped: string[];
}

/** The keys a row is named by in its skip line: OpenRouter's `id`, Google's `name`, the agent-sdk daemon's `alias`. */
const ROW_NAME_KEYS = ["id", "name", "alias"] as const;
/** How many row reasons one warning names; a list broken whole still states its count. */
export const SKIP_REASONS_SHOWN = 3;

/** The name a row is called by in a skip line: its first named key, else its position. */
export function rowName(raw: unknown, index: number): string {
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

/** Report the models one list left off because a curated row says no task this app sends serves them, and why each.
 *  Every one is named, unlike a skip line: the set is bounded by the curated rows, and a model left off a list must
 *  never go unnamed. */
export function reportUnlisted(warn: ((message: string) => void) | undefined, label: string, total: number, unlisted: readonly string[]): void {
  if (warn === undefined || unlisted.length === 0) {
    return;
  }
  warn(`inference: ${label}: left ${unlisted.length} of ${total} models off the list, which no task this app sends serves — ${unlisted.join("; ")}`);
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
