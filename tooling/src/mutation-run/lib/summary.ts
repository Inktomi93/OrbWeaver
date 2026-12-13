// What a finished report says. Zero killed gets its own exit: a sandbox that escaped to unmutated code and a
// file whose every mutant survives look identical from here, and neither may read as a clean run.

import { z } from "zod";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import type { MutantStatus, ReportMutant, ReportSurvivor } from "../../mutation-arid/index.ts";
import { MUTANT_STATUSES } from "../../mutation-arid/index.ts";

const NOT_MEASURED = "NotMeasured";

/** Stryker's statuses plus {@link NOT_MEASURED}: a Survived mutant whose run completed no test, which is no evidence either way. */
export type StatusCounts = Readonly<Record<MutantStatus | typeof NOT_MEASURED, number>>;

// A record keyed by an enum is total in zod, so the parse proves every status got its zero.
const statusZeroesSchema = z.record(z.enum(MUTANT_STATUSES), z.number());

export function countStatuses(mutants: readonly ReportMutant[]): StatusCounts {
  const counts = { ...statusZeroesSchema.parse(Object.fromEntries(MUTANT_STATUSES.map((status) => [status, 0]))), [NOT_MEASURED]: 0 };
  for (const { status, testsCompleted } of mutants) {
    counts[status === "Survived" && testsCompleted === 0 ? NOT_MEASURED : status] += 1;
  }
  return counts;
}

/** Mutants a test actually ran against. Ignored, compile-error and not-measured mutants never reached one. */
export function testedCount(counts: StatusCounts): number {
  return counts.Killed + counts.Timeout + counts.Survived + counts.NoCoverage + counts.RuntimeError;
}

const TEXT_WIDTH = 80;
const STATUS_WIDTH = 10;

function oneLine(text: string): string {
  const flat = text.replaceAll(/\s+/gu, " ").trim();
  return flat.length > TEXT_WIDTH ? `${flat.slice(0, TEXT_WIDTH - 1)}…` : flat;
}

/** One line per mutant no test killed, in file and line order: where it is, what it became, and the line it came from. */
export function survivorLines(survivors: readonly ReportSurvivor[], sourceLine: (file: string, line: number) => string): readonly string[] {
  return survivors
    .toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column)
    .map(
      (survivor) =>
        `${survivor.status.padEnd(STATUS_WIDTH)} ${survivor.file}:${String(survivor.line)}:${String(survivor.column)} ${survivor.mutator} -> ${oneLine(survivor.replacement)} | ${oneLine(sourceLine(survivor.file, survivor.line))}`,
    );
}

export const SURVIVOR_NOTE =
  "Only the mirrored tests ran. A survivor, or a NoCoverage mutant whose test lives outside the mirror, may die to another test: rerun with --with <file-or-glob...> to add suites to the mirror, or --tests to replace it, and file.ts:line-line to rerun only those lines.";

export const NOT_MEASURED_NOTE = "NOT MEASURED. Stryker scored these Survived, but their runs completed no test, so they say nothing about the tests. Rerun.";

export const ZERO_KILLED_READINGS = [
  "ZERO KILLED. Two readings, and this run cannot tell them apart:",
  "  1. The tests catch nothing in this file. The survivors above are the finding.",
  "  2. The sandbox ran unmutated code. Check it by breaking the file by hand and running its test.",
] as const;

const UNTESTED_MEANING = "A mutant that failed the sandbox type check, matched an ignore rule or completed no test never ran against one";

/** Why a run tested nothing, or null when some mutant reached a test. A run that tested nothing measured nothing, so it
 *  is no verdict in either direction: an exit 0 over zero mutants would read as a clean file. */
export function untestedReason(counts: StatusCounts): string | null {
  if (testedCount(counts) > 0) {
    return null;
  }
  const present = Object.entries(counts).filter(([, count]) => count > 0);
  if (present.length === 0) {
    return "Stryker generated no mutant for the named files or lines, so nothing was mutated";
  }
  const listed = present.map(([status, count]) => `${String(count)} ${status}`).join(", ");
  return `no mutant ran against a test (${listed}). ${UNTESTED_MEANING}. Name a wider line range or another file`;
}

export function exitForCounts(counts: StatusCounts): number {
  if (counts.NotMeasured > 0 || testedCount(counts) === 0) {
    return EXIT.toolError;
  }
  // A timeout is the runner giving up, never a case that proves the mutant wrong; a run that killed nothing is violations.
  return counts.Killed === 0 ? EXIT.violations : EXIT.clean;
}
