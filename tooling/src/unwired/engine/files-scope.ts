// The `--files` option every `pnpm unwired` verb that narrows to part of the tree reads: the graph verbs
// (tooling/src/unwired/run.ts) and coverage (tooling/src/unwired/coverage/coverage.ts) parse it here, so one value narrows both
// the same way.
import { UsageError } from "../../floor/cli/run-tool.ts";

/** The prefixes a `--files` run covers, null for the whole tree. */
export type WalkScope = readonly string[] | null;

/** Whether a repository path sits under one of a scoped run's prefixes; every path does under the whole tree. */
export const inScope = (scope: WalkScope, path: string): boolean => scope === null || scope.some((prefix) => path.startsWith(prefix));

// `--files` takes a comma-separated list of prefixes, so a member and its readers in other packages walk together.
const FILES_SEPARATOR = ",";

/** A `--files` value read as the prefixes it names, each once; null when the flag was not given.
 *  @throws {@link UsageError} When a prefix is empty. */
export function walkScope(value: string | null): WalkScope {
  if (value === null) {
    return null;
  }
  const prefixes = value.split(FILES_SEPARATOR);
  if (prefixes.includes("")) {
    throw new UsageError(`--files=${value}: every comma-separated prefix needs text`);
  }
  return [...new Set(prefixes)];
}
