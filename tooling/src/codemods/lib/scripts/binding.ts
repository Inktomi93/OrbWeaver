// Probe for `lib/binding.ts` and `lib/plan.ts`: reports, for each call of a plain name, whether the name is the
// declaration the case's plan names and which import it reads. Its fixtures are `lib/tests-binding/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { attach, withCounts } from "../../tally.ts";
import { bindsPlanned, importOf } from "../binding.ts";
import { optionalField, planField, planObject, planString, readPlan } from "../plan.ts";

const PLAN = "codemod-binding.json";
const CALL: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", kind: "identifier" } } };

export const getSelector: GetSelector<TSX> = () => CALL;

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const planned = readPlan(PLAN, (value, at) => {
    const record = planObject(value, at);
    const declaredIn = optionalField(record, at, "declaredIn", planString);
    return {
      name: planField(record, at, "name", planString),
      from: planField(record, at, "from", planString),
      ...(declaredIn === undefined ? {} : { declaredIn }),
    };
  });
  const calls = root
    .root()
    .findAll(CALL)
    .flatMap((call) => {
      const callee = call.field("function");
      if (callee === null) {
        return [];
      }
      const binding = importOf(callee, options.language);
      return [
        `${callee.text()} ${bindsPlanned(callee, planned, options.language) ? "planned" : "other"} ${binding === null ? "local" : `${binding.name} from ${binding.from}`}`,
      ];
    });
  attach("calls", calls);
  return Promise.resolve(null);
});

export default codemod;
