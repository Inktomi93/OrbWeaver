// Probe for `lib/scope.ts`: at each `probe(...)` call, reports the names in scope, the nearest binding of the names the
// call lists and the nearest parameter binding of them; for each `patterns(...)` function, what its parameters bind.
// Its fixtures are `lib/tests-scope/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { attach, withCounts } from "../../tally.ts";
import { bindingNames, namesInScope, nearestBinder } from "../scope.ts";
import { stringText } from "../syntax.ts";

const PROBE: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", regex: "^probe$" } } };
const PATTERNS: RuleConfig<TSX> = { rule: { kind: "function_declaration", has: { field: "name", regex: "^patterns$" } } };

export const getSelector: GetSelector<TSX> = () => ({ rule: { any: [PROBE.rule, PATTERNS.rule] } });

const codemod: Codemod<TSX> = withCounts((root) => {
  const top = root.root();
  const sites = top.findAll(PROBE).map((call) => {
    const names = (call.field("arguments")?.children() ?? []).flatMap((argument) => {
      const text = stringText(argument);
      return text === undefined ? [] : [text];
    });
    const nearest = nearestBinder(call, names);
    const parameter = nearestBinder(call, names, (binding) => binding.kind === "parameter");
    return {
      inScope: [...namesInScope(call)].toSorted(),
      nearest: nearest === undefined ? null : `${nearest.name} ${nearest.kind} line ${String(nearest.node.range().start.line + 1)}`,
      parameter: parameter === undefined ? null : `${parameter.name} line ${String(parameter.node.range().start.line + 1)}`,
    };
  });
  const patterns = top.findAll(PATTERNS).flatMap((fn) =>
    (fn.field("parameters")?.children() ?? []).flatMap((parameter) => {
      const pattern = parameter.field("pattern");
      return pattern === null
        ? []
        : bindingNames(pattern).map(({ local, key, rest, path }) => `${local} key=${key ?? "-"} rest=${String(rest)} path=${path.join(".")}`);
    }),
  );
  attach("sites", sites);
  attach("patterns", patterns);
  return Promise.resolve(null);
});

export default codemod;
