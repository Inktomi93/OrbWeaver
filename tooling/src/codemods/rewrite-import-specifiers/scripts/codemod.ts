// Rewrites module specifiers by an exact map, for package moves and door collapses.

import type { Codemod, Edit, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import { planEntries, planString, readPlan } from "../../lib/plan.ts";

// The map lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_MAP_FILE = "codemod-import-map.json";

const MODULE_SPECIFIER: RuleConfig<TS> = {
  rule: {
    kind: "string",
    any: [
      { inside: { kind: "import_statement" } },
      { inside: { kind: "export_statement" } },
      { inside: { kind: "arguments", inside: { kind: "call_expression", has: { field: "function", kind: "import" } } } },
    ],
  },
};

/** Every static or dynamic module specifier; the map decides which ones change. */
export const getSelector: GetSelector<TS> = () => MODULE_SPECIFIER;

const codemod: Codemod<TS> = (root, options) => {
  const map = readPlan(join(options.targetDir, options.params["map"] ?? DEFAULT_MAP_FILE), planEntries(planString));
  const rootNode = root.root();
  const specifiers = options.matches ?? rootNode.findAll(MODULE_SPECIFIER);
  const edits: Edit[] = [];
  for (const specifier of specifiers) {
    const text = specifier.text();
    const quote = text[0] ?? '"';
    const target = map.get(text.slice(1, -1));
    if (target !== undefined) {
      edits.push(specifier.replace(`${quote}${target}${quote}`));
    }
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
