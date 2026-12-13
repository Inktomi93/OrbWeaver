// Drops `castId<T>(x)` to `x` at the sites `orb/no-unsafe-cast` proved redundant: the argument already carries the brand.
// The plan is the proof: this transform has no type information, so it rewrites only the planned calls.
//
// Plan, `codemod-cast-id-sites.json`: `[{ "site": "<path>#<enclosing names>#<kind>#<ordinal>" }]`, the ordinal counting the
// file's `castId(...)` and `ids.castId(...)` calls in that scope, as the checker counts them. Write it with the `positions` param: the rule's `path:line:column` findings, as
// a JSON array, keyed in a run that rewrites nothing.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { planSites, readPlan } from "../../lib/plan.ts";
import { KEYED, keyPositions, readPositionList, shapeKeys, UNKEYED } from "../../lib/positions.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { DEFAULT_SITES_FILE } from "./plan-file.ts";

const CAST_ID = "castId";
const MEMBER_CAST_ID = ".castId";
const NEWLINE_BYTE = 0x0a;

const BARE_CALLEE = { field: "function", kind: "identifier", regex: `^${CAST_ID}$` } as const;

// The checker counts `ids.castId(...)` among the scope's calls as it counts `castId(...)`, so the keys count both.
const CAST_ID_CALL: RuleConfig<TS> = {
  rule: {
    kind: "call_expression",
    any: [{ has: BARE_CALLEE }, { has: { field: "function", kind: "member_expression", has: { field: "property", regex: `^${CAST_ID}$` } } }],
  },
};

const isBare = (call: SgNode<TS>): boolean => call.field("function")?.kind() === "identifier";

const CAST_ID_SPECIFIER: RuleConfig<TS> = {
  rule: { kind: "import_specifier", has: { kind: "identifier", regex: `^${CAST_ID}$` }, inside: { kind: "import_statement", stopBy: "end" } },
};

// An argument that is already a primary or member expression keeps its meaning without the call's parentheses.
const BARE_KINDS = new Set(["identifier", "member_expression", "subscript_expression", "call_expression", "parenthesized_expression"]);

export const getSelector: GetSelector<TS> = () => CAST_ID_CALL;

function argumentOf(call: SgNode<TS>): SgNode<TS> | null {
  const args =
    call
      .field("arguments")
      ?.children()
      .filter((child) => child.isNamed()) ?? [];
  return args.length === 1 ? (args[0] ?? null) : null;
}

// Remove the `castId` specifier once no call is left; the whole import goes when it named nothing else.
function importEdit(rootNode: SgNode<TS>): Edit | null {
  const specifier = rootNode.find(CAST_ID_SPECIFIER);
  const statement = specifier?.ancestors().find((node) => node.kind() === "import_statement");
  if (specifier === null || statement === undefined) {
    return null;
  }
  const siblings = statement.findAll({ rule: { kind: "import_specifier" } });
  if (siblings.length === 1) {
    const bytes = new TextEncoder().encode(rootNode.text());
    const { start, end } = statement.range();
    return { startPos: start.index, endPos: bytes[end.index] === NEWLINE_BYTE ? end.index + 1 : end.index, insertedText: "" };
  }
  const next = specifier.next();
  const { start } = specifier.range();
  // `castId, other` drops through the comma and its space; a trailing `other, castId` drops the comma before it.
  if (next?.text() === ",") {
    const after = next.next();
    return { startPos: start.index, endPos: after?.range().start.index ?? next.range().end.index, insertedText: "" };
  }
  const previous = specifier.prev();
  return { startPos: previous?.range().start.index ?? start.index, endPos: specifier.range().end.index, insertedText: "" };
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const rootNode = root.root();
  const calls = rootNode.findAll(CAST_ID_CALL);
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
  const dropped = calls.filter((call, index) => argumentOf(call) !== null && sites.has(keys[index] ?? ""));
  if (dropped.length === 0) {
    return Promise.resolve(null);
  }
  const edits = dropped.map(dropEdit);
  // A member call reads its own receiver, so the import goes once no bare call is left.
  const bare = calls.filter(isBare);
  const removal = bare.length > 0 && bare.every((call) => dropped.includes(call)) ? importEdit(rootNode) : null;
  return Promise.resolve(rootNode.commitEdits(removal === null ? edits : [...edits, removal]));
});

function dropEdit(call: SgNode<TS>): Edit {
  const argument = argumentOf(call);
  count("dropped", isBare(call) ? CAST_ID : MEMBER_CAST_ID);
  return call.replace(argument === null || BARE_KINDS.has(argument.kind()) ? (argument?.text() ?? "") : `(${argument.text()})`);
}

export default codemod;
