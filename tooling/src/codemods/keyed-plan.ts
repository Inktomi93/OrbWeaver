// A codemod's keying mode, workflow side: the transform keys each producer position in its file and reports the plan
// entries under `keyed` and the positions no match starts at under `unkeyed`; this collects them into the plan file the
// rewrite reads. A position in a file with no match never reaches a transform, so the run counts every position it was
// given against what came back.

import type { TransformData } from "codemod/ast-grep";
import type { FileChange } from "codemod/files";
import { createFile, deleteFile, files } from "codemod/files";
import { isRecord } from "./lib/plan.ts";
import { KEYED, UNKEYED } from "./lib/positions.ts";

const listed = (data: TransformData | undefined, key: string): readonly unknown[] => {
  const value: unknown = isRecord(data) ? data[key] : undefined;
  return Array.isArray(value) ? value.map((entry: unknown) => entry) : [];
};

/**
 * The file changes that write the keyed plan to `planPath`, or a thrown refusal naming every position that keyed no
 * match, when `given` positions went in and fewer came back keyed.
 */
export function keyedPlan(planPath: string, given: number, outputs: readonly (TransformData | undefined)[]): readonly FileChange[] {
  const entries = keyedEntries(given, outputs);
  return replaceFile(planPath, `${JSON.stringify(entries, null, 2)}\n`);
}

/** The file changes that write `text` to `path`, over the file already there. */
export function replaceFile(path: string, text: string): readonly FileChange[] {
  const created = createFile(path, text);
  return files.exists(path) ? [deleteFile(path), created] : [created];
}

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
