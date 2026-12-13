// Calls another member of the same object, `o.from(...)` to `o.to(...)`, in only the files a plan names. A member read
// that is not called, a computed `o["from"]` and a type lookup stay: the plan picks the files, and a call is the one
// shape whose result the new member must be able to stand in for.

import type { Codemod, Edit, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { planField, planObject, planStrings, planText, readPlan } from "../../lib/plan.ts";
import { count, withCounts } from "../../tally.ts";
import { DEFAULT_PLAN_FILE } from "./plan-file.ts";

/** The plan: the member to stop calling, the member to call instead, and the files, relative to the target. */
interface Plan {
  readonly from: string;
  readonly to: string;
  readonly files: readonly string[];
}

const readRenamePlan = (file: string): Plan =>
  readPlan(file, (value, at) => {
    const record = planObject(value, at);
    return { from: planField(record, at, "from", planText), to: planField(record, at, "to", planText), files: planField(record, at, "files", planStrings) };
  });

const CALLED_MEMBER: RuleConfig<TS> = {
  rule: { kind: "property_identifier", inside: { kind: "member_expression", field: "property", inside: { kind: "call_expression", field: "function" } } },
};

/** Every called member name; the plan picks the file and the name. */
export const getSelector: GetSelector<TS> = () => CALLED_MEMBER;

const codemod: Codemod<TS> = withCounts((root, options) => {
  const plan = readRenamePlan(options.params["plan"] ?? DEFAULT_PLAN_FILE);
  if (!plan.files.includes(root.relativeFilename())) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const edits: Edit[] = [];
  for (const member of options.matches ?? rootNode.findAll(CALLED_MEMBER)) {
    if (member.text() === plan.from) {
      count("rewritten", plan.from);
      edits.push(member.replace(plan.to));
    }
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
