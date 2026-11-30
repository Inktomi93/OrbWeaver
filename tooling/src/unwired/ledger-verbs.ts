// The review ledger's own verbs. `review` reads the ledger and the board and builds no graph; `judge` is the one way a
// person writes a verdict, through ./ledger-judge.ts and ./ledger.ts, so the ledger is never edited by hand.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { z } from "zod";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { UsageError } from "../floor/cli/run-tool.ts";
import type { ReviewState, RowEntry } from "./ledger.ts";
import {
  isCoverEntry,
  isRowEntry,
  itemOf,
  LEDGER_FILE,
  LEDGER_SCANS,
  openItems,
  REVIEW_STATES,
  ROW_VERDICTS,
  readLedger,
  review,
  reviewState,
  writeLedger,
} from "./ledger.ts";
import type { Ruling, Selection } from "./ledger-judge.ts";
import { judgeBatch, judgeRows, parseBatch } from "./ledger-judge.ts";

export const REVIEW_VERB = "review";
export const JUDGE_VERB = "judge";
const ROW_SCANS = z.enum(LEDGER_SCANS).exclude(["ports"]);
const STATE = z.enum(REVIEW_STATES);
const VERDICT = z.enum(ROW_VERDICTS);
const ITEM = z.coerce.number().int().positive();
const LIMIT = z.coerce.number().int().positive();
/** How many rows a text review prints before it says how many more there are. */
const DEFAULT_LIMIT = 50;
// The states a review lists by default: the rows that still owe a person a judgement.
const OWED: ReadonlySet<ReviewState> = new Set<ReviewState>(["unreviewed", "rejudge", "unmatched"]);
// The states that are not a verdict.
const SITUATIONS: ReadonlySet<ReviewState> = new Set<ReviewState>(["gone", "unmatched", "rejudge"]);

export const REVIEW_USAGE = `pnpm unwired ${REVIEW_VERB} [--scan=<${ROW_SCANS.options.join("|")}>] [--verdict=<${REVIEW_STATES.join("|")}>] [--reason=<kind>] [--file=<prefix>] [--gone] [--json] [--limit=<n>] [--root=<dir>]`;
export const JUDGE_USAGE = `pnpm unwired ${JUDGE_VERB} <key|key-prefix>... | --scan=<scan> --reason=<kind> | --from=<file> --verdict=<${ROW_VERDICTS.join("|")}> [--item=<n>] [--cite=<text>] --why=<text> [--all] [--root=<dir>]`;

// A flag value through its schema, refused by name.
function parsed<T>(schema: z.ZodType<T>, flag: string, value: string | undefined, usage: string): T | undefined {
  if (value === undefined) {
    return undefined;
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new UsageError(`--${flag}=${value}: ${z.prettifyError(result.error)}\nusage: ${usage}`);
  }
  return result.data;
}

// A parse of the verb's own arguments, its refusal a usage error that names the usage.
function withUsage<T>(usage: string, read: () => T): T {
  try {
    return read();
  } catch (refusal) {
    throw new UsageError(`${refusal instanceof Error ? refusal.message : String(refusal)}\nusage: ${usage}`, { cause: refusal });
  }
}

// Whether a review lists an entry: by default the rows still owed a judgement; `--verdict` with a state lists that
// state, and with a verdict every entry still standing that holds it, a rejudge or unmatched one too.
function shown(entry: RowEntry, held: ReviewState, asked: ReviewState | undefined): boolean {
  if (asked === undefined) {
    return OWED.has(held);
  }
  return SITUATIONS.has(asked) ? held === asked : held !== "gone" && entry.verdict === asked;
}

const label = (entry: RowEntry): string => `${entry.verdict}${itemOf(entry) === null ? "" : ` ${String(itemOf(entry))}`}`;

/** `pnpm unwired review`: the rows still owed a judgement, or those of one state, filtered by family, reason and file,
 *  as lines or JSON, then each family's counts by state. */
export function runReview(argv: readonly string[], log: (line: string) => void): number {
  const { values, positionals } = withUsage(REVIEW_USAGE, () =>
    parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        root: { type: "string" },
        scan: { type: "string" },
        verdict: { type: "string" },
        reason: { type: "string" },
        file: { type: "string" },
        gone: { type: "boolean" },
        json: { type: "boolean" },
        limit: { type: "string" },
      },
    }),
  );
  if (positionals.length > 0) {
    throw new UsageError(`${positionals.join(" ")}: unknown argument\nusage: ${REVIEW_USAGE}`);
  }
  const root = resolve(values.root ?? process.cwd());
  const scan = parsed(ROW_SCANS, "scan", values.scan, REVIEW_USAGE);
  const state = values.gone === true ? "gone" : parsed(STATE, "verdict", values.verdict, REVIEW_USAGE);
  const limit = parsed(LIMIT, "limit", values.limit, REVIEW_USAGE) ?? DEFAULT_LIMIT;
  const ledger = readLedger(root);
  const open = openItems(root);
  const family = ledger.filter(isRowEntry).filter((entry) => scan === undefined || entry.scan === scan);
  const chosen = family.filter(
    (entry) =>
      shown(entry, reviewState(entry, open), state) &&
      (values.reason === undefined || entry.kind === values.reason) &&
      (values.file === undefined || entry.key.startsWith(values.file)),
  );
  if (values.json === true) {
    process.stdout.write(
      `${JSON.stringify(
        chosen.map((entry) => ({ state: reviewState(entry, open), ...entry })),
        null,
        1,
      )}\n`,
    );
  } else {
    for (const entry of chosen.slice(0, limit)) {
      process.stdout.write(`${reviewState(entry, open)}\t${entry.scan}\t${entry.key}\t${label(entry)}\t${entry.kind}\n`);
    }
    if (chosen.length > limit) {
      log(`${String(chosen.length - limit)} more; narrow with --scan, --reason or --file, or raise --limit`);
    }
  }
  for (const { scan: name, states, unreviewed } of review(family, open)) {
    log(
      `${name}: ${Object.entries(states)
        .map(([held, count]) => `${held}=${String(count)}`)
        .join(" ")}`,
    );
    for (const { kind, keys } of unreviewed) {
      log(`  unreviewed ${kind}=${String(keys.length)}`);
    }
  }
  log(`covers=${String(ledger.filter(isCoverEntry).length)} distinct=${String(ledger.filter((entry) => entry.scan === "ports").length)} from ${LEDGER_FILE}`);
  return EXIT.clean;
}

/** `pnpm unwired judge`: write one verdict onto the rows a selection names, or a batch of verdicts from a file, and print
 *  one line per changed entry. A refusal writes nothing. */
export function runJudge(argv: readonly string[], log: (line: string) => void): number {
  const { values, positionals } = withUsage(JUDGE_USAGE, () =>
    parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        root: { type: "string" },
        scan: { type: "string" },
        reason: { type: "string" },
        from: { type: "string" },
        verdict: { type: "string" },
        item: { type: "string" },
        cite: { type: "string" },
        why: { type: "string" },
        all: { type: "boolean" },
      },
    }),
  );
  const root = resolve(values.root ?? process.cwd());
  const ledger = readLedger(root);
  const judged =
    values.from === undefined
      ? judgeRows(ledger, selectionOf(values, positionals), rulingOf(values), values.all === true)
      : judgeBatch(ledger, parseBatch(readFileSync(values.from, "utf8")));
  writeLedger(root, judged.entries);
  for (const line of judged.changed) {
    process.stdout.write(`${line}\n`);
  }
  log(`judged=${String(judged.changed.length)} in ${LEDGER_FILE}`);
  return EXIT.clean;
}

interface JudgeValues {
  readonly scan?: string | undefined;
  readonly reason?: string | undefined;
  readonly verdict?: string | undefined;
  readonly item?: string | undefined;
  readonly cite?: string | undefined;
  readonly why?: string | undefined;
}

// The rows a judge names: keys or prefixes, optionally in one family, or one family's rows of one reason.
function selectionOf(values: JudgeValues, positionals: readonly string[]): Selection {
  const scan = parsed(ROW_SCANS, "scan", values.scan, JUDGE_USAGE) ?? null;
  if (values.reason !== undefined) {
    if (scan === null || positionals.length > 0) {
      throw new UsageError(`--reason names one family's rows: pass --scan and no keys\nusage: ${JUDGE_USAGE}`);
    }
    return { by: "reason", scan, reason: values.reason };
  }
  if (positionals.length === 0) {
    throw new UsageError(`name the rows to judge: keys, key prefixes, --scan with --reason, or --from\nusage: ${JUDGE_USAGE}`);
  }
  return { by: "keys", keys: positionals, scan };
}

function rulingOf(values: JudgeValues): Ruling {
  const verdict = parsed(VERDICT, "verdict", values.verdict, JUDGE_USAGE);
  if (verdict === undefined || values.why === undefined || values.why === "") {
    throw new UsageError(`a judgement needs --verdict and --why\nusage: ${JUDGE_USAGE}`);
  }
  return { verdict, item: parsed(ITEM, "item", values.item, JUDGE_USAGE) ?? null, cite: values.cite ?? null, why: values.why };
}
