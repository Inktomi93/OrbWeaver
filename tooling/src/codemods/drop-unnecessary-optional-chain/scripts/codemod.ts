// Drops `?.` from `a?.b` and `a?.[b]` at the sites `@typescript-eslint/no-unnecessary-condition` named: the receiver's
// type holds no `null` or `undefined`, so the chain guards nothing. The plan is the proof: this transform has no type
// information, so it rewrites only the planned chains.
//
// Plan, `codemod-optional-chain-sites.json`: `[{ "site": "<path>#<enclosing names>#<kind>#<ordinal>" }]`, the ordinal
// counting the file's `?.` member and subscript chains in that scope. Write it with the `positions` param: the rule's
// `path:line:column` findings, which start at the `?.`, as a JSON array, keyed in a run that rewrites nothing.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { planSites, readPlan } from "../../lib/plan.ts";
import { KEYED, keyPositions, readPositionList, shapeKeys, UNKEYED } from "../../lib/positions.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { DEFAULT_SITES_FILE } from "./plan-file.ts";

// A call's `?.(` is a bare token, not an `optional_chain` node, so a call chain is never a match.
const OPTIONAL_CHAIN: RuleConfig<TS> = {
  rule: { kind: "optional_chain", inside: { any: [{ kind: "member_expression" }, { kind: "subscript_expression" }] } },
};

export const getSelector: GetSelector<TS> = () => OPTIONAL_CHAIN;

// `a?.b` keeps its dot; `a?.[b]` keeps only its brackets.
function dropEdit(chain: SgNode<TS>): Edit {
  const member = chain.parent()?.kind() === "member_expression";
  count("dropped", member ? "member" : "subscript");
  return chain.replace(member ? "." : "");
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const rootNode = root.root();
  const chains = rootNode.findAll(OPTIONAL_CHAIN);
  const positions = options.params["positions"];
  if (positions !== undefined) {
    const keyed = keyPositions(file, chains, readPositionList(positions));
    attach(KEYED, keyed[KEYED]);
    attach(UNKEYED, keyed[UNKEYED]);
    return Promise.resolve(null);
  }
  const sites = readPlan(
    options.params["sites"] ?? DEFAULT_SITES_FILE,
    planSites(() => true),
  );
  const keys = shapeKeys(file, chains);
  const dropped = chains.filter((_chain, index) => sites.has(keys[index] ?? ""));
  return Promise.resolve(dropped.length === 0 ? null : rootNode.commitEdits(dropped.map(dropEdit)));
});

export default codemod;
