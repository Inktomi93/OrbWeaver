// Probe for `lib/site-key.ts`: keys every name spelled `target` and every `"target"` string as one target's sites, in
// source order, with the row key of each declaration among them, and finds each declaration path the case's plan lists.
// Its fixtures are `lib/tests-site-key/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { attach, withCounts } from "../../tally.ts";
import { planField, planObject, planStrings, readPlan } from "../plan.ts";
import { declarationAt, matchKind, referenceKind, rowKey, SiteKeys } from "../site-key.ts";

const PLAN = "codemod-site-key.json";
const TARGET: RuleConfig<TSX> = {
  rule: {
    any: [
      { kind: "identifier", regex: "^target$" },
      { kind: "type_identifier", regex: "^target$" },
      { kind: "property_identifier", regex: "^target$" },
      { kind: "shorthand_property_identifier", regex: "^target$" },
      { kind: "shorthand_property_identifier_pattern", regex: "^target$" },
      { kind: "string", regex: "^.target.$" },
    ],
  },
};

// Whole nodes a codemod may match around a name spelled `target`: each keys as the kind the checker gives the name.
const HAS_TARGET = { kind: "identifier", regex: "^target$" } as const;
const WHOLE: RuleConfig<TSX> = {
  rule: {
    any: [
      { kind: "import_statement", has: { ...HAS_TARGET, stopBy: "end" } },
      { kind: "import_specifier", has: { field: "name", ...HAS_TARGET } },
      { kind: "export_specifier", has: { field: "name", ...HAS_TARGET } },
      { kind: "export_statement", has: { kind: "export_clause", has: { kind: "export_specifier", has: { field: "name", ...HAS_TARGET } } } },
      { kind: "call_expression", has: { field: "function", any: [HAS_TARGET, { kind: "member_expression", has: { field: "property", regex: "^target$" } }] } },
    ],
  },
};

export const getSelector: GetSelector<TSX> = () => TARGET;

const codemod: Codemod<TSX> = withCounts((root) => {
  const file = root.relativeFilename();
  const top = root.root();
  const keys = new SiteKeys(file);
  const sites = top.findAll(TARGET).map((node) => {
    const kind = referenceKind(node);
    // A destructured name's row key is not built: the checker side spells the whole pattern into it.
    const parent = node.parent();
    const declaration = kind === "declaration" && parent !== null && !parent.kind().endsWith("_pattern") ? parent : null;
    return `${keys.keyOf(node, kind)} ${kind}${declaration === null ? "" : ` ${rowKey(file, declaration)}`}`;
  });
  const declarations = readPlan(PLAN, (value, at) => planField(planObject(value, at), at, "declarations", planStrings));
  attach("sites", sites);
  attach(
    "matched",
    top.findAll(WHOLE).map((node) => `${node.kind()} ${matchKind(node)}`),
  );
  attach(
    "found",
    declarations.map((path) => {
      const found = declarationAt(top, path);
      return `${path} -> ${found === null ? "none" : rowKey(file, found)}`;
    }),
  );
  return Promise.resolve(null);
});

export default codemod;
