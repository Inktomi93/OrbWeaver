// Proofs, cheaper than a row's command, that a commit leaves the row's outputs current. A row whose proof holds skips its
// command; one whose proof fails runs it. Each proof loads its tool only when its row applies.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { nulList } from "./match.ts";

/** What a proof sees: the staged paths that reached its row, and git over the hook's index. A proof that holds says the
 *  outputs on disk are current for the staged sources, so the hook stages them as they are. */
export interface CurrencyCheck {
  readonly root: string;
  readonly touched: readonly string[];
  readonly git: (args: readonly string[]) => string;
}

export type CurrencyProof = (check: CurrencyCheck) => Promise<boolean>;

const MODIFIED = "M";

// Whether each staged doc was modified in place with the facts the indexes read unchanged: a body edit, an evidence
// line, a section rewrite. An added, deleted or renamed doc moves an index line.
function factsUnchanged(docs: readonly string[], git: CurrencyCheck["git"], indexFacts: (doc: { path: string; source: string }) => string): boolean {
  const statuses = nulList(git(["diff", "--cached", "--name-status", "--no-renames", "-z", "--", ...docs]));
  if (statuses.some((entry, at) => at % 2 === 0 && entry !== MODIFIED)) {
    return false;
  }
  return docs.every((path) => {
    const before = indexFacts({ path, source: git(["show", `HEAD:${path}`]) });
    return before === indexFacts({ path, source: git(["show", `:${path}`]) });
  });
}

/**
 * The doc indexes are current when the staged docs changed nothing the indexes read, or when the files on disk already
 * hold what the index renderer derives, as after every board write through `pnpm doc`. Either proof is cheaper than
 * `pnpm doc index`, which formats and writes every index.
 */
export const docIndexesCurrent: CurrencyProof = async ({ root, touched, git }) => {
  if (touched.some((path) => !path.startsWith("docs/"))) {
    return false;
  }
  const doc = await import("../doc/index.ts");
  const docs = touched.filter((path) => !doc.isGeneratedPath(path));
  // The disk copy of an index is what the hook stages once the proof holds, so it must still be the indexed copy.
  const indexesUntouched = !nulList(git(["diff", "--name-only", "-z", "--", "docs/"])).some((path) => doc.isGeneratedPath(path));
  if (docs.length === touched.length && indexesUntouched && factsUnchanged(docs, git, doc.indexFacts)) {
    return true;
  }
  const governed = doc.governedPaths(root);
  const expected = doc.expectedGeneratedFiles(governed.map((path) => ({ path, source: readFileSync(join(root, path), "utf8") })));
  const orphaned = governed.some((path) => doc.isGeneratedPath(path) && !expected.has(path));
  return !orphaned && [...expected].every(([path, text]) => existsSync(join(root, path)) && readFileSync(join(root, path), "utf8") === text);
};
