// Replaces a top-level constant with a binding from one shared home in the files a plan lists: a declaration goes with the
// comment above it (its `export` too), a file that imports the constant drops that specifier, each reference becomes the
// expression, and the binding is imported once, on the file's value import from that module when it has one.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files as targetFiles } from "codemod/files";
import { join } from "path";

// The plan lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_PLAN_FILE = "codemod-local-constants.json";

interface ConstantMove {
  /** The constant's name. */
  readonly name: string;
  /** What replaces each reference: the binding, or a member of it. */
  readonly expression: string;
  /** The name the expression needs in scope. */
  readonly binding: string;
  /** The module that exports the binding. */
  readonly from: string;
  /** Paths relative to the target directory; the move is a decision per file, never a sweep. */
  readonly files: readonly string[];
}

// A top-level declaration sits on the program, or on an export statement that does.
const TOP_LEVEL_CONST: RuleConfig<TS> = {
  rule: { kind: "lexical_declaration", any: [{ inside: { kind: "program" } }, { inside: { kind: "export_statement", inside: { kind: "program" } } }] },
};
const IMPORT_SPECIFIER: RuleConfig<TS> = { rule: { kind: "import_specifier" } };

/** Every top-level declaration and import specifier; the plan decides which files and names change. */
export const getSelector: GetSelector<TS> = () => ({ rule: { any: [TOP_LEVEL_CONST.rule, IMPORT_SPECIFIER.rule] } });

function stringField(entry: object, key: string): string | undefined {
  const value: unknown = (entry as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function parseMove(entry: unknown, planFile: string, index: number): ConstantMove {
  if (entry === null || typeof entry !== "object") {
    throw new Error(`${planFile}: move ${index} is not an object`);
  }
  const name = stringField(entry, "name");
  const expression = stringField(entry, "expression");
  const binding = stringField(entry, "binding");
  const from = stringField(entry, "from");
  const files: unknown = (entry as Record<string, unknown>)["files"];
  if (name === undefined || expression === undefined || binding === undefined || from === undefined || !Array.isArray(files)) {
    throw new Error(`${planFile}: move ${index} needs name, expression, binding, from and files`);
  }
  return { name, expression, binding, from, files: files.map((file: unknown) => String(file)) };
}

function readPlan(targetDir: string, planFile: string): readonly ConstantMove[] {
  const parsed: unknown = JSON.parse(targetFiles.read(join(targetDir, planFile)));
  if (parsed === null || typeof parsed !== "object" || !("moves" in parsed) || !Array.isArray(parsed.moves)) {
    throw new Error(`${planFile}: expected { "moves": [...] }`);
  }
  return parsed.moves.map((entry: unknown, index: number) => parseMove(entry, planFile, index));
}

/** The one `const NAME = value;` declaration at the top level, or undefined when the file has none or another scope redeclares the name. */
function declarationOf(rootNode: SgNode<TS>, declarations: readonly SgNode<TS>[], name: string): SgNode<TS> | undefined {
  const declaredAs = rootNode.findAll({ rule: { kind: "variable_declarator" } }).filter((declarator) => declarator.field("name")?.text() === name);
  if (declaredAs.length !== 1) {
    return undefined;
  }
  return declarations.find((declaration) => {
    const declarators = declaration.findAll({ rule: { kind: "variable_declarator", inside: { kind: "lexical_declaration" } } });
    return declaration.text().startsWith("const ") && declarators.length === 1 && declarators.some((declarator) => declarator.field("name")?.text() === name);
  });
}

/** The statement a declaration's deletion removes: its `export` statement when it is exported, else the declaration. */
function statementOf(declaration: SgNode<TS>): SgNode<TS> {
  const parent = declaration.parent();
  return parent !== null && parent.kind() === "export_statement" ? parent : declaration;
}

/** The comment lines that sit directly above the statement, so the explanation leaves with the constant it explained. */
function leadingComments(statement: SgNode<TS>): readonly SgNode<TS>[] {
  const comments: SgNode<TS>[] = [];
  let expectedLine = statement.range().start.line;
  for (let before = statement.prev(); before !== null && before.kind() === "comment" && before.range().end.line === expectedLine - 1; before = before.prev()) {
    comments.push(before);
    expectedLine = before.range().start.line;
  }
  return comments;
}

// Parents that make an identifier a binding, not a reference: a rewrite would replace the binding with an expression.
const BINDING_PARENTS: ReadonlySet<string> = new Set([
  "required_parameter",
  "optional_parameter",
  "function_declaration",
  "function_expression",
  "generator_function",
  "generator_function_declaration",
  "import_specifier",
  "import_clause",
  "namespace_import",
  "export_specifier",
  "catch_clause",
  "array_pattern",
  "rest_pattern",
  "assignment_pattern",
  "pair_pattern",
  "enum_declaration",
  "internal_module",
  "labeled_statement",
]);

const NAME_OCCURRENCE_KINDS = ["identifier", "shorthand_property_identifier", "shorthand_property_identifier_pattern"] as const;

/** Whether the name appears outside the binding the move removes as something a plain rename cannot reach: a parameter, a destructured or
 *  shorthand property, another import or export binding, a function name. The move skips such a file whole rather than guess which scope
 *  each use is in. */
function isNameRebound(rootNode: SgNode<TS>, name: string, removed: SgNode<TS>): boolean {
  const inside = removed.range();
  return rootNode.findAll({ rule: { any: NAME_OCCURRENCE_KINDS.map((kind) => ({ kind, regex: `^${name}$` })) } }).some((occurrence) => {
    const at = occurrence.range().start.index;
    if (at >= inside.start.index && at < inside.end.index) {
      return false;
    }
    const parent = occurrence.parent();
    const arrowParameter = parent?.kind() === "arrow_function" && parent.field("parameter")?.range().start.index === at;
    return occurrence.kind() !== "identifier" || arrowParameter || (parent !== null && BINDING_PARENTS.has(parent.kind()));
  });
}

/** The specifier a file imports the name with under its own spelling, when the file imports the constant instead of declaring it. */
function importedSpecifier(rootNode: SgNode<TS>, name: string): SgNode<TS> | undefined {
  return rootNode.findAll(IMPORT_SPECIFIER).find((specifier) => specifier.field("name")?.text() === name && specifier.field("alias") === null);
}

/** The edit that drops a specifier: its whole import statement when it is the statement's only one, else the specifier from the list. */
function specifierRemoval(specifier: SgNode<TS>, text: string): Edit | undefined {
  const named = specifier.parent();
  const statement = named?.parent()?.parent();
  if (named === null || named.kind() !== "named_imports" || statement === null || statement === undefined || statement.kind() !== "import_statement") {
    return undefined;
  }
  const kept = named.children().filter((child) => child.kind() === "import_specifier" && child.range().start.index !== specifier.range().start.index);
  if (kept.length > 0) {
    return named.replace(`{ ${kept.map((child) => child.text()).join(", ")} }`);
  }
  const end = statement.range().end.index;
  return { startPos: statement.range().start.index, endPos: text.charAt(end) === "\n" ? end + 1 : end, insertedText: "" };
}

function importsBinding(statements: readonly SgNode<TS>[], binding: string): boolean {
  return statements.some((statement) => statement.findAll(IMPORT_SPECIFIER).some((specifier) => specifier.field("name")?.text() === binding));
}

/** A value import of `from` the file already has, which takes a new binding on its own list; a type-only import cannot carry one. */
function valueImportOf(statements: readonly SgNode<TS>[], from: string, edited: ReadonlySet<number>): SgNode<TS> | undefined {
  return statements
    .filter((statement) => !statement.text().startsWith("import type") && statement.field("source")?.text().slice(1, -1) === from)
    .flatMap((statement) => statement.findAll({ rule: { kind: "named_imports" } }))
    .find((named) => !edited.has(named.range().start.index));
}

/** The edits that import each binding the file does not already have: onto a value import of its module, else a new line after the last
 *  import, or above the file's first remaining statement when it has none. */
function importEdits(rootNode: SgNode<TS>, needed: ReadonlyMap<string, ConstantMove>, removed: ReadonlySet<number>, edited: ReadonlySet<number>): Edit[] {
  const statements = rootNode.findAll({ rule: { kind: "import_statement" } });
  const missing = [...needed.values()].filter((entry) => !importsBinding(statements, entry.binding));
  const edits: Edit[] = [];
  const lines: string[] = [];
  for (const entry of missing) {
    const named = valueImportOf(statements, entry.from, edited);
    if (named === undefined) {
      lines.push(`import { ${entry.binding} } from "${entry.from}";`);
      continue;
    }
    const names = named
      .children()
      .filter((child) => child.kind() === "import_specifier")
      .map((child) => child.text());
    edits.push(named.replace(`{ ${[...names, entry.binding].join(", ")} }`));
  }
  if (lines.length === 0) {
    return edits;
  }
  const last = statements.filter((statement) => !removed.has(statement.range().start.index)).at(-1);
  if (last !== undefined) {
    const at = last.range().end.index;
    return [...edits, { startPos: at, endPos: at, insertedText: lines.map((line) => `\n${line}`).join("") }];
  }
  // A file with no import statement takes them above its first remaining statement, below any header comment.
  const first = rootNode.children().find((child) => child.kind() !== "comment" && !removed.has(child.range().start.index));
  const at = first?.range().start.index ?? 0;
  return [...edits, { startPos: at, endPos: at, insertedText: `${lines.join("\n")}\n\n` }];
}

/** The references a move rewrites: every identifier of the name outside the binding it removes. */
function referenceEdits(rootNode: SgNode<TS>, move: ConstantMove, removed: SgNode<TS>): Edit[] {
  const inside = removed.range();
  return rootNode
    .findAll({ rule: { kind: "identifier", regex: `^${move.name}$` } })
    .filter((reference) => reference.range().start.index < inside.start.index || reference.range().start.index >= inside.end.index)
    .map((reference) => reference.replace(move.expression));
}

// One move's edits in one file: the removal and the rewritten references, with the import statement or list they touch.
interface MoveEdits {
  readonly edits: readonly Edit[];
  readonly removedAt: number;
  readonly editedAt: number | undefined;
}

/** The edits for a file that declares the constant: its statement and comments go, its references are rewritten. */
function declaredMove(rootNode: SgNode<TS>, declaration: SgNode<TS>, move: ConstantMove): MoveEdits | undefined {
  const statement = statementOf(declaration);
  if (isNameRebound(rootNode, move.name, statement)) {
    return undefined;
  }
  const first = leadingComments(statement).at(-1) ?? statement;
  const removal = { startPos: first.range().start.index, endPos: statement.range().end.index, insertedText: "" };
  return { edits: [removal, ...referenceEdits(rootNode, move, statement)], removedAt: statement.range().start.index, editedAt: undefined };
}

/** The edits for a file that imports the constant: its specifier goes, its references are rewritten. */
function importedMove(rootNode: SgNode<TS>, text: string, move: ConstantMove): MoveEdits | undefined {
  const specifier = importedSpecifier(rootNode, move.name);
  const removal = specifier === undefined ? undefined : specifierRemoval(specifier, text);
  if (specifier === undefined || removal === undefined || isNameRebound(rootNode, move.name, specifier)) {
    return undefined;
  }
  // A whole-statement removal also takes the statement out of the import list the binding may land on.
  return { edits: [removal, ...referenceEdits(rootNode, move, specifier)], removedAt: removal.startPos, editedAt: specifier.parent()?.range().start.index };
}

const codemod: Codemod<TS> = (root, options) => {
  const plan = readPlan(options.targetDir, options.params["plan"] ?? DEFAULT_PLAN_FILE);
  const moves = plan.filter((entry) => entry.files.includes(root.relativeFilename()));
  if (moves.length === 0) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const text = rootNode.text();
  const declarations = rootNode.findAll(TOP_LEVEL_CONST);
  const edits: Edit[] = [];
  const removed = new Set<number>();
  const edited = new Set<number>();
  const needed = new Map<string, ConstantMove>();
  for (const move of moves) {
    const declaration = declarationOf(rootNode, declarations, move.name);
    const done = declaration === undefined ? importedMove(rootNode, text, move) : declaredMove(rootNode, declaration, move);
    if (done === undefined) {
      continue;
    }
    edits.push(...done.edits);
    removed.add(done.removedAt);
    if (done.editedAt !== undefined) {
      edited.add(done.editedAt);
    }
    needed.set(move.binding, move);
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  // First, so an insertion at the start of a deleted statement's neighbour is applied before the deletion that ends there.
  return Promise.resolve(rootNode.commitEdits([...importEdits(rootNode, needed, removed, edited), ...edits]));
};

export default codemod;
