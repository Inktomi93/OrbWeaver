// Judging ledger rows: the one way a verdict enters the review ledger (./ledger.ts) after a run records the row.
//
// - A changed entry is the old one with its verdict, item or cite and reasoning replaced, parsed through the ledger's own
//   schema, so a verdict the schema refuses (an item verdict with no item, a keep with no cite) never lands.
// - The earlier verdict and reasoning stay in the new reasoning, one step back, so a judgement never erases its context.
// - Every entry the change does not touch is the same object, so its line is written as it was.
// - Only row entries take a verdict. A cover's or a distinct pair's verdict is its form.
import { z } from "zod";
import { UsageError } from "../../floor/cli/run-tool.ts";
import type { Ledger, LedgerEntry, RowEntry, RowScan } from "./ledger.ts";
import { isRowEntry, itemOf, LEDGER_SCANS, parseRowEntry, ROW_VERDICTS } from "./ledger.ts";

type RowVerdict = (typeof ROW_VERDICTS)[number];

/** A person's judgement of a row: the verdict, the item or cite it needs, and why. */
export interface Ruling {
  readonly verdict: RowVerdict;
  readonly item: number | null;
  readonly cite: string | null;
  readonly why: string;
}

/** Which rows a judgement names: keys or key prefixes, optionally in one family, or every row of a family the scanner
 *  gave one reason. */
export type Selection =
  | { readonly by: "keys"; readonly keys: readonly string[]; readonly scan: RowScan | null }
  | { readonly by: "reason"; readonly scan: RowScan; readonly reason: string };

/** A judged ledger and one line per changed entry, `judged\tscan\tkey\tbefore -> after`. */
export interface Judgement {
  readonly entries: Ledger;
  readonly changed: readonly string[];
}

/** One line of a batch: where it sits in the batch, the row it names and the judgement. */
export interface BatchLine {
  readonly line: number;
  readonly scan: RowScan | null;
  readonly key: string;
  readonly ruling: Ruling;
}

const WAS = " | was ";
const label = (entry: RowEntry): string => `${entry.verdict}${itemOf(entry) === null ? "" : ` ${String(itemOf(entry))}`}`;

// The verdicts whose item the ledger requires; the work verdicts take an item once one is filed.
const ITEM_REQUIRED: ReadonlySet<RowVerdict> = new Set<RowVerdict>(["item", "gap"]);

// A ruling's verdict fields as the schema reads them; a missing item or cite stays missing, so the schema names it.
function verdictFields(ruling: Ruling): { readonly verdict: RowVerdict; readonly cite?: string; readonly item?: number | null } {
  if (ruling.verdict === "deliberate") {
    return ruling.cite === null ? { verdict: ruling.verdict } : { verdict: ruling.verdict, cite: ruling.cite };
  }
  if (ruling.verdict === "unreviewed") {
    return { verdict: ruling.verdict };
  }
  if (ruling.item === null && ITEM_REQUIRED.has(ruling.verdict)) {
    return { verdict: ruling.verdict };
  }
  return { verdict: ruling.verdict, item: ruling.item };
}

const reasonOf = (refusal: unknown): string => (refusal instanceof Error ? refusal.message : String(refusal));

// The entry a ruling makes of `entry`, through the ledger's schema.
function ruled(entry: RowEntry, ruling: Ruling): RowEntry {
  const { scan, key, kind, firstSeen, lastSeen, gone } = entry;
  const earlier = entry.reasoning.split(WAS)[0] ?? "";
  const reasoning = earlier === "" ? ruling.why : `${ruling.why}${WAS}${label(entry)}: ${earlier}`;
  try {
    return parseRowEntry({ scan, key, kind, reasoning, firstSeen, lastSeen, gone, ...verdictFields(ruling) });
  } catch (refusal) {
    throw new UsageError(`${scan} ${key}: the ledger refuses ${ruling.verdict}: ${reasonOf(refusal)}`, { cause: refusal });
  }
}

// The rows of `ledger` a selector names: an exact key, else every key it opens.
function matching(rows: readonly RowEntry[], selector: string, scan: RowScan | null): readonly RowEntry[] {
  const family = rows.filter((entry) => scan === null || entry.scan === scan);
  const exact = family.filter((entry) => entry.key === selector);
  return exact.length > 0 ? exact : family.filter((entry) => entry.key.startsWith(selector));
}

// Apply rulings to the chosen rows, by object identity, and name each change.
function apply(ledger: Ledger, rulings: ReadonlyMap<RowEntry, Ruling>): Judgement {
  const changed: string[] = [];
  const entries = ledger.map((entry): LedgerEntry => {
    const ruling = isRowEntry(entry) ? rulings.get(entry) : undefined;
    if (ruling === undefined || !isRowEntry(entry)) {
      return entry;
    }
    const next = ruled(entry, ruling);
    changed.push(`judged\t${entry.scan}\t${entry.key}\t${label(entry)} -> ${label(next)}`);
    return next;
  });
  return { entries, changed: changed.toSorted() };
}

/** Judge the rows a selection names with one ruling.
 *  @throws UsageError When a selector names no row, when more than one row matches without `all`, or when the ledger's
 *  schema refuses the ruling; nothing is judged then. */
export function judgeRows(ledger: Ledger, selection: Selection, ruling: Ruling, all: boolean): Judgement {
  const rows = ledger.filter(isRowEntry);
  const chosen =
    selection.by === "reason"
      ? rows.filter((entry) => entry.scan === selection.scan && entry.kind === selection.reason)
      : selection.keys.flatMap((selector) => {
          const found = matching(rows, selector, selection.scan);
          if (found.length === 0) {
            throw new UsageError(`${selector}: no ledger row has this key or key prefix`);
          }
          return found;
        });
  if (chosen.length === 0) {
    throw new UsageError(`no ${selection.scan} row reports for the reason ${selection.by === "reason" ? selection.reason : ""}`);
  }
  const unique = [...new Set(chosen)];
  if (unique.length > 1 && !all) {
    throw new UsageError(`${String(unique.length)} rows match; pass --all to judge them all`);
  }
  return apply(ledger, new Map(unique.map((entry) => [entry, ruling])));
}

/** Judge every line of a batch, or none.
 *  @throws UsageError Naming the first line whose key names no single row or whose ruling the schema refuses. */
export function judgeBatch(ledger: Ledger, lines: readonly BatchLine[]): Judgement {
  const rows = ledger.filter(isRowEntry);
  const rulings = new Map<RowEntry, Ruling>();
  for (const { line, scan: family, key, ruling } of lines) {
    const found = rows.filter((row) => row.key === key && (family === null || row.scan === family));
    const [entry, ...more] = found;
    if (entry === undefined) {
      throw new UsageError(`line ${String(line)}: ${key}: no ledger row has this key`);
    }
    if (more.length > 0) {
      throw new UsageError(`line ${String(line)}: ${key}: rows of ${found.map((row) => row.scan).join(", ")} have this key; name the scan`);
    }
    try {
      ruled(entry, ruling);
    } catch (refusal) {
      throw new UsageError(`line ${String(line)}: ${reasonOf(refusal)}`, { cause: refusal });
    }
    rulings.set(entry, ruling);
  }
  return apply(ledger, rulings);
}

const jsonLine = z.strictObject({
  scan: z.enum(LEDGER_SCANS).exclude(["ports"]).optional(),
  key: z.string().min(1),
  verdict: z.enum(ROW_VERDICTS),
  item: z.int().positive().optional(),
  cite: z.string().min(1).optional(),
  why: z.string().min(1),
});
const ITEM = /^\d+$/u;
const TAB = "\t";

// A TSV line's fields before the line schema reads them.
interface TsvFields {
  readonly key: string;
  readonly verdict: string;
  readonly item?: number;
  readonly cite?: string;
  readonly why: string;
}

// One TSV line, `key, verdict, item or cite, why`: the third column is the cite for a keep, else the item.
function tsvLine(text: string): TsvFields {
  const [key = "", verdict = "", third = "", ...why] = text.split(TAB);
  const fields = { key, verdict, why: why.join(TAB) };
  if (third === "") {
    return fields;
  }
  if (verdict === "deliberate") {
    return { ...fields, cite: third };
  }
  if (!ITEM.test(third)) {
    throw new Error(`${third}: not an item id`);
  }
  return { ...fields, item: Number(third) };
}

// One batch line read by the line schema.
function batchLine(raw: string, line: number): BatchLine {
  try {
    const parsed = jsonLine.parse(raw.trimStart().startsWith("{") ? JSON.parse(raw) : tsvLine(raw));
    return {
      line,
      scan: parsed.scan ?? null,
      key: parsed.key,
      ruling: { verdict: parsed.verdict, item: parsed.item ?? null, cite: parsed.cite ?? null, why: parsed.why },
    };
  } catch (refusal) {
    const reason = refusal instanceof z.ZodError ? z.prettifyError(refusal) : reasonOf(refusal);
    throw new UsageError(`line ${String(line)}: ${reason}`, { cause: refusal });
  }
}

/** A batch's lines: JSON objects or TSV rows of `key, verdict, item|cite, why`; blank lines are skipped.
 *  @throws UsageError Naming the first line that reads as neither. */
export function parseBatch(text: string): readonly BatchLine[] {
  return text.split("\n").flatMap((raw, at): BatchLine[] => (raw.trim() === "" ? [] : [batchLine(raw, at + 1)]));
}
