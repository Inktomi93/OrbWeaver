// Per-file counts a transform reports as its data, by metric and label, beside any value it attaches by key. A worker
// runs files one after another, so both start empty for each file and go out with that file's result.

import type { Codemod, SgRoot, TransformData, TransformOptions, TypesMap } from "codemod/ast-grep";

const counts = new Map<string, Map<string, number>>();
const attached = new Map<string, TransformData>();

export function count(metric: string, label: string): void {
  const byLabel = counts.get(metric) ?? new Map<string, number>();
  byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
  counts.set(metric, byLabel);
}

/** Report `value` under `key` in this file's data, beside the counts. */
export function attach(key: string, value: TransformData): void {
  attached.set(key, value);
}

/** The counts and attached values since the last call, as `{ metric: { label: count }, key: value }`, then cleared. */
function takeData(): TransformData {
  const data: Record<string, TransformData> = {};
  for (const [metric, byLabel] of counts) {
    data[metric] = Object.fromEntries(byLabel);
  }
  for (const [key, value] of attached) {
    data[key] = value;
  }
  counts.clear();
  attached.clear();
  return data;
}

/** A transform that returns its file's new text, reporting the file's counts beside it. */
export function withCounts<T extends TypesMap>(transformFile: (root: SgRoot<T>, options: TransformOptions<T>) => Promise<string | null>): Codemod<T> {
  return async (root, options) => {
    // A file that threw partway leaves its data behind; it is not this file's.
    takeData();
    const edit = await transformFile(root, options);
    return { edit, data: takeData() };
  };
}
