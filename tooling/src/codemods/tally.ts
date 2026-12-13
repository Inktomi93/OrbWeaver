// Per-file counts a transform reports as its data, by metric and label. A worker runs files one after another, so the
// counts start at zero for each file and go out with that file's result.

import type { Codemod, SgRoot, TransformData, TransformOptions, TypesMap } from "codemod/ast-grep";

const counts = new Map<string, Map<string, number>>();

export function count(metric: string, label: string): void {
  const byLabel = counts.get(metric) ?? new Map<string, number>();
  byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
  counts.set(metric, byLabel);
}

/** The counts since the last call, as `{ metric: { label: count } }`, then cleared. */
function takeCounts(): TransformData {
  const data: Record<string, Record<string, number>> = {};
  for (const [metric, byLabel] of counts) {
    data[metric] = Object.fromEntries(byLabel);
  }
  counts.clear();
  return data;
}

/** A transform that returns its file's new text, reporting the file's counts beside it. */
export function withCounts<T extends TypesMap>(transformFile: (root: SgRoot<T>, options: TransformOptions<T>) => Promise<string | null>): Codemod<T> {
  return async (root, options) => {
    // A file that threw partway leaves its counts behind; they are not this file's.
    counts.clear();
    const edit = await transformFile(root, options);
    return { edit, data: takeCounts() };
  };
}
