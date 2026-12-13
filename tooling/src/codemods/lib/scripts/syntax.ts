// Probe for `lib/syntax.ts`: reports what each `probe(x)` argument unwraps to and where its outermost wrapper sits, the
// member each access names, and the text of each object key. Its fixtures are `lib/tests-syntax/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { attach, withCounts } from "../../tally.ts";
import { keyText, memberName, outerOf, stringText, unwrap } from "../syntax.ts";

const PROBE: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", regex: "^probe$" } } };
const ACCESS: RuleConfig<TSX> = { rule: { any: [{ kind: "member_expression" }, { kind: "subscript_expression" }] } };
const PAIR: RuleConfig<TSX> = { rule: { kind: "pair" } };
const STRING: RuleConfig<TSX> = { rule: { any: [{ kind: "string" }, { kind: "template_string" }] } };

export const getSelector: GetSelector<TSX> = () => PROBE;

const codemod: Codemod<TSX> = withCounts((root) => {
  const top = root.root();
  const unwrapped = top.findAll(PROBE).flatMap((call) =>
    (call.field("arguments")?.children() ?? [])
      .filter((argument) => argument.isNamed())
      .map((argument) => {
        const inner = unwrap(argument);
        return `${argument.text()} -> ${inner.text()}; outer of it: ${outerOf(inner).parent()?.kind() ?? "none"}`;
      }),
  );
  attach("unwrapped", unwrapped);
  attach(
    "members",
    top.findAll(ACCESS).map((access) => `${access.text()} -> ${memberName(access) ?? "?"}`),
  );
  attach(
    "keys",
    top.findAll(PAIR).map((pair) => `${pair.field("key")?.text() ?? ""} -> ${keyText(pair.field("key")) ?? "?"}`),
  );
  attach(
    "strings",
    top.findAll(STRING).map((literal) => `${literal.text()} -> ${stringText(literal) ?? "?"}`),
  );
  return Promise.resolve(null);
});

export default codemod;
