// Probe for `lib/members.ts`: deletes every list member whose name starts with `drop`, all in one call so neighbours
// form runs. Its fixtures are `lib/tests-members/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { deleteMembers } from "../members.ts";

const DROPPED = "^drop";

const MEMBER: RuleConfig<TSX> = {
  rule: {
    any: [
      { kind: "pair", has: { field: "key", regex: DROPPED } },
      { kind: "shorthand_property_identifier", regex: DROPPED },
      { kind: "identifier", regex: DROPPED, inside: { kind: "arguments" } },
      { kind: "import_specifier", has: { field: "name", regex: DROPPED } },
      { kind: "export_specifier", has: { field: "name", regex: DROPPED } },
      { kind: "variable_declarator", has: { field: "name", regex: DROPPED } },
      { kind: "property_identifier", regex: DROPPED, inside: { kind: "enum_body" } },
      { kind: "enum_assignment", has: { field: "name", regex: DROPPED } },
    ],
  },
};

export const getSelector: GetSelector<TSX> = () => MEMBER;

const codemod: Codemod<TSX> = (root) => {
  const top = root.root();
  const edits = deleteMembers(top.findAll(MEMBER));
  return Promise.resolve(edits.length === 0 ? null : top.commitEdits([...edits]));
};

export default codemod;
