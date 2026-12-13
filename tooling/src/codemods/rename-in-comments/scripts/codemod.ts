// Renames exact names inside comments by a map read from the target directory, so prose that cites a renamed
// variable or attribute follows the rename. Code and string literals are untouched; their own codemods own them.

import type { Codemod, Edit, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import { planEntries, planMember, planString, readPlan } from "../../lib/plan.ts";

const DEFAULT_MAP_FILE = "codemod-comment-map.json";

// Every grammar this runs on (TypeScript, TSX, CSS) names its comment node `comment`.
const COMMENT: RuleConfig<TS> = { rule: { kind: "comment" } };

export const getSelector: GetSelector<TS> = () => COMMENT;

function escapeRegExp(name: string): string {
  return name.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

const codemod: Codemod<TS> = (root, options) => {
  const map = readPlan(join(options.targetDir, options.params["map"] ?? DEFAULT_MAP_FILE), planMember("names", planEntries(planString)));
  // A name matches whole: not inside a longer name on either side.
  const patterns = [...map].map(([from, to]) => [new RegExp(`(?<![\\w-])${escapeRegExp(from)}(?![\\w-])`, "gu"), to] as const);
  const rootNode = root.root();
  const comments = options.matches ?? rootNode.findAll(COMMENT);
  const edits: Edit[] = [];
  for (const comment of comments) {
    const text = comment.text();
    let next = text;
    for (const [pattern, to] of patterns) {
      next = next.replace(pattern, to);
    }
    if (next !== text) {
      edits.push(comment.replace(next));
    }
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
