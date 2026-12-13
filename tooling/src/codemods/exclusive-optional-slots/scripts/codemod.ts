// Splits a reviewed props interface into one arm per render mode, by a plan of row keys. Each mode keeps its fields'
// original declarations and makes the other modes' fields optional-never; members outside the modes stay on the shared
// base. A field listed in two modes is allowed in both and forbidden in the rest. The alias keeps the interface's
// export: a module-private interface becomes a module-private alias.
//
// Plan, `codemod-exclusive-optional-slots.json` in the target: `{ "interfaces": [{ "row": "<path>:<Interface>",
// "modes": [["a"], ["b", "c"]], "inactive"?: { "<field>": "<type>" } }] }`. An `inactive` field may accompany another
// mode with that type instead of `never`: an off Boolean switch, the default ramp.
import type { Codemod, Edit, GetSelector, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { failStep } from "codemod/runtime";
import { leadingComments } from "../../lib/members.ts";
import { optionalField, planEntries, planField, planList, planObject, planString, planStrings, readPlan } from "../../lib/plan.ts";
import { rowKey, splitRowKey } from "../../lib/site-key.ts";
import { keyText } from "../../lib/syntax.ts";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_PLAN = "codemod-exclusive-optional-slots.json";

interface PlannedInterface {
  readonly row: string;
  readonly modes: readonly (readonly string[])[];
  readonly inactive: ReadonlyMap<string, string>;
}

function readInterfaces(path: string): readonly PlannedInterface[] {
  return readPlan(path, (value, at) =>
    planField(
      planObject(value, at),
      at,
      "interfaces",
      planList((entry, where) => {
        const record = planObject(entry, where);
        return {
          row: planField(record, where, "row", planString),
          modes: planField(record, where, "modes", planList(planStrings)),
          inactive: optionalField(record, where, "inactive", planEntries(planString)) ?? new Map<string, string>(),
        };
      }),
    ),
  );
}

/** The files a plan names, for the workflow to visit. */
export function plannedFiles(path: string): readonly string[] {
  return [...new Set(readInterfaces(path).flatMap(({ row }) => splitRowKey(row)?.path ?? []))];
}

const SELECTOR = { rule: { kind: "interface_declaration" } } as const;

export const getSelector: GetSelector<TS> = () => SELECTOR;

interface Field {
  readonly name: string;
  readonly allowed: string;
  readonly forbidden: string;
  readonly removal: Edit;
}

const SPACE = 32;
const TAB = 9;
const LINE_FEED = 10;
// A member's indent inside an arm, its doc comment's line included.
const ARM_INDENT = "      ";

function removal(start: SgNode<TS>, end: SgNode<TS>, bytes: Uint8Array): Edit {
  const first = start.range().start.index;
  let line = first;
  while (line > 0 && (bytes[line - 1] === SPACE || bytes[line - 1] === TAB)) {
    line--;
  }
  const last = end.range().end.index;
  const ownLine = (line === 0 || bytes[line - 1] === LINE_FEED) && bytes[last] === LINE_FEED;
  return { startPos: ownLine ? line : first, endPos: ownLine ? last + 1 : last, insertedText: "" };
}

function fieldOf(node: SgNode<TS>, inactive: ReadonlyMap<string, string> | undefined, bytes: Uint8Array): Field {
  const key = node.field("name");
  const name = keyText(key) ?? "";
  const docs = leadingComments(node);
  const semicolon = node.next()?.kind() === ";" ? node.next() : null;
  const last = semicolon ?? node;
  // A comment on the field's own line after it is the field's note, and moves with it.
  const note = last.next();
  const trailing = note?.kind() === "comment" && note.range().start.line === last.range().end.line ? note : null;
  return {
    name,
    allowed: `${docs.map((doc) => `${doc.text()}\n${ARM_INDENT}`).join("")}${node.text()};${trailing === null ? "" : ` ${trailing.text()}`}`,
    forbidden: `${node.children().some((child) => child.kind() === "readonly") ? "readonly " : ""}${key?.text() ?? name}?: ${inactive?.get(name) ?? "never"};`,
    removal: removal(docs[0] ?? node, trailing ?? last, bytes),
  };
}

// The alias over the renamed base: one arm per mode, each allowing its own fields and forbidding the rest.
function aliasOf(declaration: SgNode<TS>, name: string, groups: readonly (readonly string[])[], fields: readonly Field[]): string {
  const params = declaration.field("type_parameters");
  const args =
    params
      ?.children()
      .filter((child) => child.kind() === "type_parameter")
      .map((param) => param.field("name")?.text()) ?? [];
  const arms = groups.map(
    (group) => `  | {\n${fields.map((field) => `${ARM_INDENT}${group.includes(field.name) ? field.allowed : field.forbidden}`).join("\n")}\n    }`,
  );
  return `type ${name}${params?.text() ?? ""} = ${name}Base${args.length === 0 ? "" : `<${args.join(", ")}>`} & (\n${arms.join("\n")}\n);`;
}

const codemod: Codemod<TS> = withCounts((root, { matches, params }) => {
  const file = root.relativeFilename();
  const planned = new Map(readInterfaces(params["plan"] ?? DEFAULT_PLAN).map((entry) => [entry.row, entry]));
  const top = root.root();
  const edits: Edit[] = [];
  const bytes = new TextEncoder().encode(top.text());
  const found = new Set<string>();
  for (const declaration of matches ?? top.findAll(SELECTOR)) {
    const parent = declaration.parent();
    const name = declaration.field("name");
    const entry = planned.get(rowKey(file, declaration));
    if (parent === null || name === null || entry === undefined) {
      continue;
    }
    found.add(entry.row);
    const groups = entry.modes;
    const exported = parent.kind() === "export_statement";
    const keys = new Set(groups.flat());
    const fields =
      declaration
        .field("body")
        ?.children()
        .filter((member) => member.kind() === "property_signature" && keys.has(keyText(member.field("name")) ?? ""))
        .map((field) => fieldOf(field, entry.inactive, bytes)) ?? [];
    if (fields.length !== keys.size) {
      failStep(`the plan and the tree disagree: ${entry.row} lacks a field its modes name`, { file });
    }
    if (exported) {
      edits.push({ startPos: parent.range().start.index, endPos: declaration.range().start.index, insertedText: "" });
    }
    edits.push(name.replace(`${name.text()}Base`), ...fields.map((field) => field.removal));
    edits.push({
      startPos: declaration.range().end.index,
      endPos: declaration.range().end.index,
      insertedText: `\n\n${exported ? "export " : ""}${aliasOf(declaration, name.text(), groups, fields)}`,
    });
    count("exclusive prop interfaces", name.text());
  }
  const missing = [...planned.keys()].filter((row) => splitRowKey(row)?.path === file && !found.has(row));
  if (missing.length > 0) {
    failStep(`the plan and the tree disagree: ${missing.join(", ")} is no interface in ${file}`, { file });
  }
  return Promise.resolve(edits.length === 0 ? null : top.commitEdits(edits));
});

export default codemod;
