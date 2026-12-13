// Moves named imports from one module to another in the listed files, renaming each moved binding and its references.
// A named re-export from the module, `export { a } from`, moves the same way and keeps the name it exports.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import type { PlanReader } from "../../lib/plan.ts";
import { parsePlan, planEntries, planField, planList, planObject, planString, planStrings, readPlan } from "../../lib/plan.ts";

// The plan lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_PLAN_FILE = "codemod-import-moves.json";

interface ImportMove {
  readonly from: string;
  readonly to: string;
  /** Imported name to its name in `to`; an equal pair moves the name without renaming it. */
  readonly names: ReadonlyMap<string, string>;
  /** Paths relative to the target directory; the move is a decision per file, never a sweep. */
  readonly files: readonly string[];
}

const MODULE_STATEMENT: RuleConfig<TS> = {
  rule: {
    any: [{ kind: "import_statement" }, { kind: "export_statement", all: [{ has: { field: "source", kind: "string" } }, { has: { kind: "export_clause" } }] }],
  },
};

/** Every import statement and named re-export; the plan decides which files and modules change. */
export const getSelector: GetSelector<TS> = () => MODULE_STATEMENT;

/** The two statements that name a module's exports: an import binds them, a re-export passes them on. */
type StatementKind = "import" | "export";
const STATEMENT_KINDS: readonly StatementKind[] = ["import", "export"];
const kindOf = (statement: SgNode<TS>): StatementKind => (statement.kind() === "import_statement" ? "import" : "export");

const readMove: PlanReader<ImportMove> = (value, at) => {
  const move = planObject(value, at);
  return {
    from: planField(move, at, "from", planString),
    to: planField(move, at, "to", planString),
    names: planField(move, at, "names", planEntries(planString)),
    files: planField(move, at, "files", planStrings),
  };
};

const readPlanMoves: PlanReader<readonly ImportMove[]> = (value, at) => planField(planObject(value, at), at, "moves", planList(readMove));

// A workflow that composes this transform hands its plan inline as `moves`, so a dry run writes no plan file the
// target would then hold.
const movesOf = (params: Readonly<Record<string, string | undefined>>, targetDir: string): readonly ImportMove[] => {
  const inline = params["moves"];
  return inline === undefined ? readPlan(join(targetDir, params["plan"] ?? DEFAULT_PLAN_FILE), readPlanMoves) : parsePlan(inline, readPlanMoves, "moves");
};

function sourceOf(statement: SgNode<TS>): string | undefined {
  return statement
    .field("source")
    ?.find({ rule: { kind: "string_fragment" } })
    ?.text();
}

const isTypeOnly = (statement: SgNode<TS>): boolean => statement.children().some((child) => child.kind() === "type");

function specifiersOf(statement: SgNode<TS>): readonly SgNode<TS>[] {
  return kindOf(statement) === "import"
    ? (statement.find({ rule: { kind: "named_imports" } })?.findAll({ rule: { kind: "import_specifier" } }) ?? [])
    : (statement.find({ rule: { kind: "export_clause" } })?.findAll({ rule: { kind: "export_specifier" } }) ?? []);
}

// `name` or `name as alias`, with the imported name swapped and an inline `type` kept, which `verbatimModuleSyntax`
// needs on a type-only name. A re-export with no alias keeps the name it exported.
function respell(specifier: SgNode<TS>, renamed: string, kind: StatementKind): string {
  const imported = specifier.field("name")?.text() ?? "";
  const alias = specifier.field("alias")?.text() ?? (kind === "export" && renamed !== imported ? imported : null);
  const type = isTypeOnly(specifier) ? "type " : "";
  return `${type}${alias === null ? renamed : `${renamed} as ${alias}`}`;
}

function statementText(kind: StatementKind, typeOnly: boolean, specifiers: readonly string[], module: string): string {
  return `${kind} ${typeOnly ? "type " : ""}{ ${specifiers.join(", ")} } from "${module}";`;
}

const NEWLINE = 0x0a;

// Deleting a whole statement also takes its line break, so no blank line is left between imports.
function deleteStatement(statement: SgNode<TS>, bytes: Uint8Array): Edit {
  const { start, end } = statement.range();
  const newline = bytes[end.index] === NEWLINE ? 1 : 0;
  return { startPos: start.index, endPos: end.index + newline, insertedText: "" };
}

interface MoveContext {
  readonly statements: readonly SgNode<TS>[];
  readonly bytes: Uint8Array;
  readonly renames: Map<string, string>;
}

// Where one statement shape's moved names go, by destination module: each destination's names, and the last door statement
// that gave one up, after which a new import of it is inserted.
interface Arrivals {
  readonly names: string[];
  last: SgNode<TS>;
}

// One door statement's specifiers: those that stay are returned, and each moved one joins its destination's arrivals.
function leaveDoor(door: SgNode<TS>, from: readonly ImportMove[], arrivals: Map<string, Arrivals>, context: MoveContext): readonly string[] {
  const kept: string[] = [];
  for (const specifier of specifiersOf(door)) {
    const imported = specifier.field("name")?.text() ?? "";
    const move = from.find((each) => each.names.has(imported));
    const renamed = move?.names.get(imported);
    if (move === undefined || renamed === undefined) {
      kept.push(specifier.text());
      continue;
    }
    const arrival = arrivals.get(move.to) ?? { names: [], last: door };
    arrival.names.push(respell(specifier, renamed, kindOf(door)));
    arrival.last = door;
    arrivals.set(move.to, arrival);
    // a re-export binds no local name, so no reference renames
    if (kindOf(door) === "import" && specifier.field("alias") === null && renamed !== imported) {
      context.renames.set(imported, renamed);
    }
  }
  return kept;
}

// Each destination's import: merged into the file's own import of it, or new lines after the last door that fed it.
function arrivalEdits(
  arrivals: ReadonlyMap<string, Arrivals>,
  { kind, typeOnly }: Shape,
  context: MoveContext,
): { readonly edits: Edit[]; readonly inserted: ReadonlyMap<SgNode<TS>, readonly string[]> } {
  const edits: Edit[] = [];
  const inserted = new Map<SgNode<TS>, string[]>();
  for (const [to, { names, last }] of arrivals) {
    const existing = context.statements.find((statement) => sourceOf(statement) === to && hasShape(statement, { kind, typeOnly }));
    if (existing === undefined) {
      inserted.set(last, [...(inserted.get(last) ?? []), statementText(kind, typeOnly, names, to)]);
    } else {
      edits.push(existing.replace(statementText(kind, typeOnly, [...new Set([...specifiersOf(existing).map((specifier) => specifier.text()), ...names])], to)));
    }
  }
  return { edits, inserted };
}

// A statement's shape: an import or a re-export, of values or of types only. Names move only between statements of one
// shape.
interface Shape {
  readonly kind: StatementKind;
  readonly typeOnly: boolean;
}
const hasShape = (statement: SgNode<TS>, { kind, typeOnly }: Shape): boolean => kindOf(statement) === kind && isTypeOnly(statement) === typeOnly;
const SHAPES: readonly Shape[] = STATEMENT_KINDS.flatMap((kind) => [true, false].map((typeOnly) => ({ kind, typeOnly })));

// Every move of one statement shape at once. A door statement whose names go to several destinations takes one edit,
// and a destination fed by several doors gains one statement, so no two edits touch one statement.
function moveShape(moves: readonly ImportMove[], shape: Shape, context: MoveContext): readonly Edit[] {
  const arrivals = new Map<string, Arrivals>();
  const doors: { readonly door: SgNode<TS>; readonly kept: readonly string[] }[] = [];
  for (const door of context.statements.filter((statement) => hasShape(statement, shape))) {
    const from = moves.filter((move) => move.from === sourceOf(door));
    const kept = from.length === 0 ? [] : leaveDoor(door, from, arrivals, context);
    if (from.length > 0 && kept.length < specifiersOf(door).length) {
      doors.push({ door, kept });
    }
  }
  const { edits, inserted } = arrivalEdits(arrivals, shape, context);
  for (const { door, kept } of doors) {
    const lines = [...(kept.length === 0 ? [] : [statementText(shape.kind, shape.typeOnly, kept, sourceOf(door) ?? "")]), ...(inserted.get(door) ?? [])];
    edits.push(lines.length === 0 ? deleteStatement(door, context.bytes) : door.replace(lines.join("\n")));
  }
  return edits;
}

// A move whose `from` and `to` are one module renames in place: each named specifier, and each shorthand key a
// `const { name } = await import(module)` destructures, so a renamed export keeps every static and dynamic importer.
function renameInPlace(move: ImportMove, rootNode: SgNode<TS>, context: MoveContext): readonly Edit[] {
  const specifiers = context.statements.filter((candidate) => sourceOf(candidate) === move.from).flatMap(specifiersOf);
  return [...specifiers.flatMap((specifier) => renameSpecifier(specifier, move, context)), ...renameDynamicKeys(move, rootNode, context)];
}

function renameSpecifier(specifier: SgNode<TS>, move: ImportMove, context: MoveContext): readonly Edit[] {
  const imported = specifier.field("name")?.text() ?? "";
  const renamed = move.names.get(imported);
  if (renamed === undefined || renamed === imported) {
    return [];
  }
  const kind = specifier.kind() === "import_specifier" ? "import" : "export";
  if (kind === "import" && specifier.field("alias") === null) {
    context.renames.set(imported, renamed);
  }
  return [specifier.replace(respell(specifier, renamed, kind))];
}

function renameDynamicKeys(move: ImportMove, rootNode: SgNode<TS>, context: MoveContext): readonly Edit[] {
  const destructure = {
    kind: "variable_declarator",
    has: {
      field: "value",
      kind: "await_expression",
      has: { kind: "call_expression", has: { kind: "arguments", has: { kind: "string", regex: `^["']${escapeRegex(move.from)}["']$` } } },
    },
  } as const;
  const edits: Edit[] = [];
  // `{ name }` binds the export's own name, so its references rename too; `{ name: local }` renames only the key.
  for (const key of rootNode.findAll({ rule: { kind: "shorthand_property_identifier_pattern", inside: { kind: "object_pattern", inside: destructure } } })) {
    const renamed = move.names.get(key.text());
    if (renamed !== undefined && renamed !== key.text()) {
      edits.push(key.replace(renamed));
      context.renames.set(key.text(), renamed);
    }
  }
  // A `property_identifier` whose parent is a pair pattern is that pair's key; its value side binds an `identifier`.
  const keyed = { kind: "property_identifier", inside: { kind: "pair_pattern", inside: { kind: "object_pattern", inside: destructure } } } as const;
  for (const key of rootNode.findAll({ rule: keyed })) {
    const renamed = move.names.get(key.text());
    if (renamed !== undefined && renamed !== key.text()) {
      edits.push(key.replace(renamed));
    }
  }
  return edits;
}

function escapeRegex(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);
}

const codemod: Codemod<TS> = (root, options) => {
  const plan = movesOf(options.params, options.targetDir);
  const file = root.relativeFilename();
  const moves = plan.filter((move) => move.files.includes(file));
  if (moves.length === 0) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const context: MoveContext = { statements: rootNode.findAll(MODULE_STATEMENT), bytes: new TextEncoder().encode(rootNode.text()), renames: new Map() };
  const across = moves.filter((move) => move.from !== move.to);
  const edits = [
    ...moves.filter((move) => move.from === move.to).flatMap((move) => renameInPlace(move, rootNode, context)),
    ...SHAPES.flatMap((shape) => moveShape(across, shape, context)),
  ];
  for (const [name, renamed] of context.renames) {
    // Value bindings are `identifier`s and type bindings `type_identifier`s; keys, members and strings are other kinds.
    const references = rootNode.findAll({
      rule: { any: [{ kind: "identifier" }, { kind: "type_identifier" }], regex: `^${name}$`, not: { inside: { kind: "import_statement", stopBy: "end" } } },
    });
    edits.push(...references.map((reference) => reference.replace(renamed)));
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
