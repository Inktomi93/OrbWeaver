// Runs one transform on the file a workflow's `forEachFile` callback receives: parse it, skip it when the transform's
// selector matches nothing, write the new text, and hand back the transform's data for the step's result.

import type { Codemod, GetSelector, TransformData, TypesMap } from "codemod/ast-grep";
import { parse } from "codemod/ast-grep";
import type { WorkflowFile } from "codemod/workflow";

export interface RunOptions {
  readonly params: Record<string, string>;
  readonly language: string;
  readonly targetDir: string;
}

export async function runTransform<T extends TypesMap>(
  file: WorkflowFile,
  transform: Codemod<T>,
  getSelector: GetSelector<T>,
  options: RunOptions,
): Promise<TransformData | undefined> {
  const root = parse<T>(file);
  const matches = root.root().findAll(getSelector({ params: options.params }));
  if (matches.length === 0) {
    return undefined;
  }
  const result = await transform(root, { ...options, params: { ...options.params }, matches });
  if (typeof result === "string") {
    file.write(result);
    return undefined;
  }
  if (typeof result?.edit === "string") {
    file.write(result.edit);
  }
  return result?.data;
}
