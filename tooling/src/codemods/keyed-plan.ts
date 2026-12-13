// A codemod's keying mode, workflow side: the transform keys each producer position in its file and reports the plan
// entries under `keyed` and the positions no match starts at under `unkeyed`; this collects them into the plan file the
// rewrite reads. A position in a file with no match never reaches a transform, so the run counts every position it was
// given against what came back.

import type { TransformData } from "codemod/ast-grep";
import type { FileChange } from "codemod/files";
import { deleteFile, files } from "codemod/files";
import { isRecord } from "./lib/plan.ts";
import { KEYED, UNKEYED } from "./lib/positions.ts";

const listed = (data: TransformData | undefined, key: string): readonly unknown[] => {
  const value: unknown = isRecord(data) ? data[key] : undefined;
  return Array.isArray(value) ? value.map((entry: unknown) => entry) : [];
};

/**
 * The keyed plan's text, or a thrown refusal naming every position that keyed no match, when `given` positions went in
 * and fewer came back keyed. Compute it in a step before {@link clearedFiles} clears the old plan, so a refusal keeps it.
 */
export function keyedPlanText(given: number, outputs: readonly (TransformData | undefined)[]): string {
  return `${JSON.stringify(keyedEntries(given, outputs), null, 2)}\n`;
}

/**
 * The file changes that delete each of `paths` that exists. `commitChanges` refuses a delete and a create of one path in
 * one commit, so a step that rewrites a file commits these first and its `createFile` in the next step.
 */
export const clearedFiles = (paths: readonly string[]): FileChange[] => paths.filter((path) => files.exists(path)).map((path) => deleteFile(path));

/** Every entry a keying run's files reported, and a refusal when fewer than `given` came back keyed. */
export function keyedEntries(given: number, outputs: readonly (TransformData | undefined)[]): readonly unknown[] {
  const entries = outputs.flatMap((data) => listed(data, KEYED));
  const missed = outputs.flatMap((data) => listed(data, UNKEYED)).map(String);
  if (missed.length > 0 || entries.length !== given) {
    const unseen = given - entries.length - missed.length;
    const reasons = [
      ...(missed.length > 0 ? [`no match starts at ${missed.join(", ")}`] : []),
      ...(unseen > 0 ? [`${String(unseen)} sit in files with no match`] : []),
    ];
    throw new Error(`keyed ${String(entries.length)} of ${String(given)} positions: ${reasons.join("; ")}`);
  }
  return entries;
}
