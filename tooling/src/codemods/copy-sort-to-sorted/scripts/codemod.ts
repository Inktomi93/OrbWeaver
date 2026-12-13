// Rewrites a copy-then-sort of an array, `[...x].sort(f)`, `x.slice().sort(f)` or `Array.from(x).sort(f)`, to
// `x.toSorted(f)` at the sites `orb/prefer-to-sorted` listed. This transform has no type information and a Set or an
// iterator has no `toSorted`, so the plan is the proof: it rewrites only the planned calls.
//
// Plan, `codemod-to-sorted-sites.json`: `[{ "site": "<path>#<enclosing names>#<kind>#<ordinal>" }]`, the ordinal counting the
// file's `.sort(...)` calls in that scope. Write it with the `positions` param: the rule's `path:line:column` findings,
// as a JSON array, keyed in a run that rewrites nothing.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { planSites, readPlan } from "../../lib/plan.ts";
import { KEYED, keyPositions, readPositionList, shapeKeys, UNKEYED } from "../../lib/positions.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { DEFAULT_SITES_FILE } from "./plan-file.ts";

const SORT_CALL: RuleConfig<TS> = {
  rule: { kind: "call_expression", has: { field: "function", kind: "member_expression", has: { field: "property", regex: "^sort$" } } },
};

// An operand that is already a primary or member expression keeps its meaning in front of `.toSorted`.
const BARE_KINDS = new Set(["identifier", "member_expression", "subscript_expression", "call_expression", "parenthesized_expression", "this", "array"]);

export const getSelector: GetSelector<TS> = () => SORT_CALL;

const namedChildren = (node: SgNode<TS> | null): SgNode<TS>[] => node?.children().filter((child) => child.isNamed()) ?? [];

// The operand a receiver copies, when the receiver is one of the copy spellings.
function copiedOperand(receiver: SgNode<TS>): SgNode<TS> | null {
  if (receiver.kind() === "array") {
    const [only, ...rest] = namedChildren(receiver);
    return rest.length === 0 && only?.kind() === "spread_element" ? (namedChildren(only)[0] ?? null) : null;
  }
  const callee = receiver.kind() === "call_expression" ? receiver.field("function") : null;
  if (callee?.kind() !== "member_expression") {
    return null;
  }
  const name = callee.field("property")?.text();
  const args = namedChildren(receiver.field("arguments"));
  if (name === "slice" && args.length === 0) {
    return callee.field("object");
  }
  const [source, ...more] = args;
  return name === "from" && callee.field("object")?.text() === "Array" && more.length === 0 && source?.kind() !== "spread_element" ? (source ?? null) : null;
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const calls = root.root().findAll(SORT_CALL);
  const positions = options.params["positions"];
  if (positions !== undefined) {
    const keyed = keyPositions(file, calls, readPositionList(positions));
    attach(KEYED, keyed[KEYED]);
    attach(UNKEYED, keyed[UNKEYED]);
    return Promise.resolve(null);
  }
  const sites = readPlan(
    options.params["sites"] ?? DEFAULT_SITES_FILE,
    planSites(() => true),
  );
  const keys = shapeKeys(file, calls);
  const edits: Edit[] = [];
  for (const [index, call] of calls.entries()) {
    const callee = call.field("function");
    const receiver = callee?.field("object") ?? null;
    const operand = receiver === null ? null : copiedOperand(receiver);
    if (callee !== null && operand !== null && sites.has(keys[index] ?? "")) {
      const text = BARE_KINDS.has(operand.kind()) ? operand.text() : `(${operand.text()})`;
      edits.push(callee.replace(`${text}.toSorted`));
      count("rewritten", "toSorted");
    }
  }
  return Promise.resolve(edits.length === 0 ? null : root.root().commitEdits(edits));
});

export default codemod;
