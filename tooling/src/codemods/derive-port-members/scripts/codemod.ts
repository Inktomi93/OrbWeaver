// Rewrites hand-typed port members and restating aliases to derive from their owner (`Owner["m"]`, `Pick<Owner, …>`
// for a whole port, the owner's alias), adds the type-only imports and door exports the derive needs. The targets come from `pnpm unwired ports`, which
// matched each member to its owner with the type checker; this transform only edits text at those declarations.
//
// Plan, `codemod-port-targets.json`: the `{ "targets": [...] }` that `pnpm unwired ports` writes, with each member,
// collapse and alias target's `line` replaced by `row`, the row key (`<path>:Home.member`) of the member or alias it
// names first. The `positions` param names the producer's file; a run with it rewrites nothing and writes that plan.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode, TransformData } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files as targetFiles } from "codemod/files";
import { join } from "path";
import type { PlanReader } from "../../lib/plan.ts";
import { isRecord, optionalField, planField, planList, planNumber, planObject, planString, planStrings, readPlan } from "../../lib/plan.ts";
import { KEYED, positionText, UNKEYED } from "../../lib/positions.ts";
import { rowKey } from "../../lib/site-key.ts";
import { attach, withCounts } from "../../tally.ts";
import { DEFAULT_TARGETS_FILE } from "./plan-file.ts";

// Only these kinds are mechanical; the census leaves the others to judgment.
// The census's APPLIED_KINDS; the sandbox cannot import it, so the list is repeated here and the fixtures pin it.
const APPLIED_KINDS = new Set(["derive", "derive-params", "concept", "add-door-export"]);
// `type`: an alias that restates its owner's shape gets the owner's type as its value.
const EDITED_FORMS = new Set(["member", "collapse", "type"]);

interface TargetExport {
  readonly file: string;
  readonly name: string;
  readonly from: string | null;
}

interface PortTarget {
  readonly kind: string;
  readonly form: string;
  readonly file: string;
  /** The producer's 1-based line of the first named member or alias; a keying run reads it. */
  readonly line?: number;
  /** The row key of the first named member or alias; the rewrite reads it. */
  readonly row?: string;
  readonly members: readonly string[];
  readonly type: string | null;
  readonly imports: readonly { readonly name: string; readonly from: string }[];
  readonly exports: readonly TargetExport[];
}

const MEMBER: RuleConfig<TS> = { rule: { any: [{ kind: "property_signature" }, { kind: "method_signature" }] } };

/** Every file may hold a target or a door export; the targets file decides. */
export const getSelector: GetSelector<TS> = () => ({ rule: { kind: "program" } });

const planNullableString: PlanReader<string | null> = (value, at) => (value === null ? null : planString(value, at));

const readExport: PlanReader<TargetExport> = (value, at) => {
  const record = planObject(value, at);
  return {
    file: planField(record, at, "file", planString),
    name: planField(record, at, "name", planString),
    from: planField(record, at, "from", planNullableString),
  };
};

const readImport: PlanReader<PortTarget["imports"][number]> = (value, at) => {
  const record = planObject(value, at);
  return { name: planField(record, at, "name", planString), from: planField(record, at, "from", planString) };
};

const readTarget: PlanReader<PortTarget> = (value, at) => {
  const record = planObject(value, at);
  const line = optionalField(record, at, "line", planNumber);
  const row = optionalField(record, at, "row", planString);
  return {
    kind: planField(record, at, "kind", planString),
    form: planField(record, at, "form", planString),
    file: planField(record, at, "file", planString),
    ...(line === undefined ? {} : { line }),
    ...(row === undefined ? {} : { row }),
    members: planField(record, at, "members", planStrings),
    // An export-only target names no type.
    type: optionalField(record, at, "type", planNullableString) ?? null,
    imports: planField(record, at, "imports", planList(readImport)),
    exports: planField(record, at, "exports", planList(readExport)),
  };
};

// A targets file: the keyed plan, or the producer's file a keying run reads.
function readTargets(path: string): readonly PortTarget[] {
  return readPlan(path, (value, at) => planField(planObject(value, at), at, "targets", planList(readTarget)));
}

const applied = (target: PortTarget): boolean => APPLIED_KINDS.has(target.kind);
const edited = (target: PortTarget): boolean => applied(target) && EDITED_FORMS.has(target.form);

const nameOf = (member: SgNode<TS>): string => member.find({ rule: { kind: "property_identifier" } })?.text() ?? "";

const ALIAS: RuleConfig<TS> = { rule: { kind: "type_alias_declaration" } };

// The member or alias a target names first, by its producer line or by its row key.
function declarationOf(rootNode: SgNode<TS>, file: string, target: PortTarget): SgNode<TS> | undefined {
  const candidates = target.form === "type" ? rootNode.findAll(ALIAS) : rootNode.findAll(MEMBER);
  if (target.row !== undefined) {
    return candidates.find((candidate) => rowKey(file, candidate) === target.row);
  }
  // A collapse names its port by any member on the line; a member or alias by its first name.
  const named = (candidate: SgNode<TS>): boolean => {
    if (target.form === "collapse") {
      return target.members.includes(nameOf(candidate));
    }
    const name = target.form === "type" ? candidate.field("name")?.text() : nameOf(candidate);
    return name === target.members[0];
  };
  return candidates.find((candidate) => candidate.range().start.line + 1 === target.line && named(candidate));
}

// A keying run: the row key of each edited target in this file, by its index in the producer's list.
function keyTargets(rootNode: SgNode<TS>, file: string, targets: readonly PortTarget[]): void {
  const keyed: TransformData[] = [];
  const unkeyed: string[] = [];
  for (const [index, target] of targets.entries()) {
    if (target.file !== file || !edited(target)) {
      continue;
    }
    const declaration = declarationOf(rootNode, file, target);
    if (declaration === undefined) {
      unkeyed.push(`${positionText({ path: file, line: target.line ?? 0 })} ${target.members[0] ?? ""}`);
    } else {
      keyed.push({ target: index, row: rowKey(file, declaration) });
    }
  }
  attach(KEYED, keyed);
  attach(UNKEYED, unkeyed);
}

/** How many targets a keying run must key: every applied member, collapse and alias target. */
export function editedCount(producerFile: string): number {
  return readTargets(producerFile).filter(edited).length;
}

/** The plan text a keying run writes: the producer's targets, each keyed one carrying its row in place of its line. */
export function keyedTargetsText(producerFile: string, keyed: readonly unknown[]): string {
  const parsed: unknown = JSON.parse(targetFiles.read(producerFile));
  const targets = isRecord(parsed) && Array.isArray(parsed["targets"]) ? parsed["targets"] : [];
  const rows = new Map(keyed.flatMap((entry) => (isRecord(entry) && typeof entry["target"] === "number" ? [[entry["target"], entry["row"]]] : [])));
  const rekeyed = targets.map((entry: unknown, index) => {
    const row = rows.get(index);
    if (!isRecord(entry) || row === undefined) {
      return entry;
    }
    const { line: _line, ...rest } = entry;
    return { ...rest, row };
  });
  return `${JSON.stringify({ ...(isRecord(parsed) ? parsed : {}), targets: rekeyed }, null, 2)}\n`;
}

// `readonly a?: (x) => y` keeps its modifiers and swaps the annotation; a method becomes a property.
function deriveMember(member: SgNode<TS>, type: string): Edit {
  if (member.is("property_signature")) {
    const annotation = member.children().find((child) => child.is("type_annotation"));
    if (annotation !== undefined) {
      return annotation.replace(`: ${type}`);
    }
  }
  const optional = member.children().some((child) => child.text() === "?") ? "?" : "";
  return member.replace(`${nameOf(member)}${optional}: ${type}`);
}

const membersOf = (body: SgNode<TS>): readonly SgNode<TS>[] => body.children().filter((child) => child.isNamed() && child.kind() !== "comment");

// The whole port becomes `Pick<Owner, …>` only when the target names every member it declares and nothing else.
function collapsePort(member: SgNode<TS>, target: PortTarget, type: string): Edit[] | null {
  const body = member.parent();
  if (body === null) {
    return null;
  }
  const declared = membersOf(body);
  const names = new Set(target.members);
  const exact =
    declared.length === names.size && declared.every((child) => (child.is("property_signature") || child.is("method_signature")) && names.has(nameOf(child)));
  if (!exact) {
    return null;
  }
  const readonly = declared.every((child) => child.children().some((part) => part.is("readonly")));
  const slice = readonly ? `Readonly<${type}>` : type;
  const holder = body.parent();
  if (body.is("interface_body") && holder?.is("interface_declaration") === true) {
    const plain = !holder.children().some((child) => child.is("extends_type_clause") || child.is("type_parameters"));
    return plain ? [{ startPos: body.range().start.index, endPos: body.range().end.index, insertedText: `extends ${slice} {}` }] : null;
  }
  return body.is("object_type") ? [body.replace(slice)] : null;
}

// Not the port's whole body: each named member in that body derives on its own.
function memberwise(first: SgNode<TS> | undefined, target: PortTarget, type: string): Edit[] {
  const body = first?.parent() ?? null;
  const home = /^([A-Za-z_$][\w$]*)/u.exec(type.replace(/^Pick</u, ""))?.[1] ?? "";
  return (body === null ? [] : membersOf(body))
    .filter((candidate) => target.members.includes(nameOf(candidate)))
    .map((candidate) => deriveMember(candidate, `${home}["${nameOf(candidate)}"]`));
}

function memberEdits(rootNode: SgNode<TS>, file: string, target: PortTarget): Edit[] {
  const { type } = target;
  if (type === null || target.row === undefined) {
    return [];
  }
  const declaration = declarationOf(rootNode, file, target);
  if (target.form === "type") {
    const value = declaration?.field("value") ?? null;
    return value === null ? [] : [value.replace(type)];
  }
  if (target.form === "collapse") {
    return (declaration === undefined ? null : collapsePort(declaration, target, type)) ?? memberwise(declaration, target, type);
  }
  return declaration === undefined ? [] : [deriveMember(declaration, type)];
}

const IMPORT_BRACES = /(?<!\{)\{([^}]*)\}/u;

const sourceOf = (statement: SgNode<TS>): string =>
  statement
    .find({ rule: { kind: "string" } })
    ?.text()
    .slice(1, -1) ?? "";

const declares = (present: string, name: string): boolean => new RegExp(`(?:^|[\\s,{])(?:type\\s+)?${name}(?:\\s*,|\\s*$)`, "u").test(present);

// Extend an existing import from `from` with the missing names, or return the new statement's text.
function importEdit(statements: readonly SgNode<TS>[], from: string, names: ReadonlySet<string>): Edit | string | null {
  const existing = statements.find((statement) => sourceOf(statement) === from);
  const present = existing === undefined ? "" : (IMPORT_BRACES.exec(existing.text())?.[1] ?? "");
  const missing = [...names].filter((name) => !declares(present, name));
  if (missing.length === 0) {
    return null;
  }
  const clause = existing?.find({ rule: { kind: "named_imports" } }) ?? null;
  if (existing === undefined || clause === null) {
    return `import type { ${missing.join(", ")} } from "${from}";`;
  }
  const typeOnly = existing.text().startsWith("import type");
  const spelled = missing.map((name) => (typeOnly ? name : `type ${name}`)).join(", ");
  return clause.replace(`{ ${[present.trim().replace(/,\s*$/u, ""), spelled].filter((part) => part !== "").join(", ")} }`);
}

// One `import type { … } from "spec"` per specifier: extend an existing import, else add one after the last import.
function importEdits(rootNode: SgNode<TS>, imports: readonly { readonly name: string; readonly from: string }[]): Edit[] {
  const statements = rootNode.children().filter((child) => child.is("import_statement"));
  const bySource = new Map<string, Set<string>>();
  for (const entry of imports) {
    bySource.set(entry.from, (bySource.get(entry.from) ?? new Set()).add(entry.name));
  }
  const results = [...bySource].map(([from, names]) => importEdit(statements, from, names));
  const edits = results.filter((result): result is Edit => result !== null && typeof result !== "string");
  const added = results.filter((result): result is string => typeof result === "string");
  if (added.length > 0) {
    const anchor = statements.at(-1);
    const at = anchor === undefined ? 0 : anchor.range().end.index;
    edits.push({ startPos: at, endPos: at, insertedText: anchor === undefined ? `${added.join("\n")}\n` : `\n${added.join("\n")}` });
  }
  return edits;
}

// A door that already exports the name, directly or as an alias (`X as Name`), gets no second export: TS2300.
function exportsName(rootNode: SgNode<TS>, name: string): boolean {
  const spelled = new RegExp(`(?:[{,]\\s*(?:type\\s+)?|\\bas\\s+)${name}\\s*[,}]`, "u");
  return rootNode.children().some((child) => child.is("export_statement") && spelled.test(child.text()));
}

// `export` on a local declaration, or `export type { Name } from "…"` on a door.
function exportEdits(rootNode: SgNode<TS>, entries: readonly TargetExport[]): Edit[] {
  const edits: Edit[] = [];
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.from === null) {
      const declaration = rootNode.children().find(
        (child) =>
          (child.is("interface_declaration") || child.is("type_alias_declaration")) &&
          child
            .children()
            .find((part) => part.is("type_identifier"))
            ?.text() === entry.name,
      );
      if (declaration !== undefined) {
        edits.push({ startPos: declaration.range().start.index, endPos: declaration.range().start.index, insertedText: "export " });
      }
      continue;
    }
    if (!exportsName(rootNode, entry.name)) {
      lines.push(`export type { ${entry.name} } from "${entry.from}";`);
    }
  }
  if (lines.length > 0) {
    const anchor = rootNode
      .children()
      .filter((child) => child.is("export_statement") || child.is("import_statement"))
      .at(-1);
    const at = anchor === undefined ? 0 : anchor.range().end.index;
    edits.push({ startPos: at, endPos: at, insertedText: `\n${lines.join("\n")}` });
  }
  return edits;
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const rootNode = root.root();
  const positions = options.params["positions"];
  if (positions !== undefined) {
    keyTargets(rootNode, file, readTargets(join(options.targetDir, positions)));
    return Promise.resolve(null);
  }
  const targets = readTargets(join(options.targetDir, options.params["targets"] ?? DEFAULT_TARGETS_FILE)).filter(applied);
  const mine = targets.filter((target) => target.file === file && edited(target));
  const doors = targets.flatMap((target) => target.exports).filter((entry) => entry.file === file);
  const unique = [...new Map(doors.map((entry) => [`${entry.name}|${entry.from ?? ""}`, entry])).values()];
  const edits = [
    ...mine.flatMap((target) => memberEdits(rootNode, file, target)),
    ...importEdits(
      rootNode,
      mine.flatMap((target) => target.imports),
    ),
    ...exportEdits(rootNode, unique),
  ];
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
