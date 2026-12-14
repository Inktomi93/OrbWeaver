// Applies a reviewed export disposition table in two passes the workflow runs (`workflow.ts` beside this file).
//
// - `survey` reads the table and, in each file it names, finds every top-level declaration of each row's name. It
//   reports a row it finds, with the refusal its shape earns: a default export, an unexport of a name nothing exports,
//   a value and a type that share the name, or an unexport of one declarator among several. A row it does not report has
//   moved.
// - `edit` takes the orders the workflow joined from the survey and the checker's sites report: a declaration goes, or
//   loses its `export`, and each export specifier the report planned for it goes, its statement too when it held no
//   other. An order that finds nothing stops the file: the tree changed after the report.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { planTarget } from "../../../floor/shared-facts/import-specifier.ts";
import { deleteMembers, statementDeletion } from "../../lib/members.ts";
import { parsePlan, readPlan } from "../../lib/plan.ts";
import { KEYED } from "../../lib/positions.ts";
import { stringText } from "../../lib/syntax.ts";
import { attach, count, withCounts } from "../../tally.ts";
import type { EditOrder, Matched, Refusal, Row, Surveyed } from "./dispositions.ts";
import { readOrders, readTable } from "./dispositions.ts";
import { CHECK_PASS, DEFAULT_TABLE_FILE, EDIT_PASS, SURVEY_KEY } from "./plan-file.ts";

const TOP_LEVEL: RuleConfig<TSX> = { rule: { kind: "program" } };

/** Every file: the table or the orders decide which ones change. */
export const getSelector: GetSelector<TSX> = () => TOP_LEVEL;

const EXPORT_STATEMENT = "export_statement";
const DEFAULT_KEYWORD = "default";
// The tokens of `export default x` and `export = x`.
const ASSIGNING: ReadonlySet<string> = new Set([DEFAULT_KEYWORD, "="]);
const VARIABLE_KINDS: ReadonlySet<string> = new Set(["lexical_declaration", "variable_declaration"]);
const VALUE_KINDS: ReadonlySet<string> = new Set(["function_declaration", "generator_function_declaration", "function_signature", "internal_module"]);
const TYPE_KINDS: ReadonlySet<string> = new Set(["interface_declaration", "type_alias_declaration"]);
// A class and an enum declare a value and a type under one name.
const BOTH_KINDS: ReadonlySet<string> = new Set(["class_declaration", "abstract_class_declaration", "enum_declaration"]);

/** One top-level declaration of a name: the node that declares it and the statement that holds it. */
interface Declared {
  readonly name: string;
  /** A variable declarator, or the declaration itself. */
  readonly node: SgNode<TSX>;
  readonly statement: SgNode<TSX>;
  readonly exported: boolean;
  readonly isDefault: boolean;
  readonly space: "value" | "type" | "both";
}

// `declare` and a top-level `namespace` wrap the declaration they hold.
function unwrapped(node: SgNode<TSX>): SgNode<TSX> {
  const inner = node.children().find((child) => child.isNamed());
  return (node.kind() === "ambient_declaration" || node.kind() === "expression_statement") && inner !== undefined ? unwrapped(inner) : node;
}

function declaredIn(statement: SgNode<TSX>): readonly Declared[] {
  const exported = statement.kind() === EXPORT_STATEMENT;
  const held = exported ? statement.field("declaration") : statement;
  if (held === null) {
    return [];
  }
  const isDefault = exported && statement.children().some((child) => child.kind() === DEFAULT_KEYWORD);
  const declaration = unwrapped(held);
  const base = { statement, exported, isDefault };
  if (VARIABLE_KINDS.has(declaration.kind())) {
    return declaration
      .children()
      .filter((child) => child.kind() === "variable_declarator" && child.field("name")?.kind() === "identifier")
      .map((declarator) => ({ ...base, name: declarator.field("name")?.text() ?? "", node: declarator, space: "value" }));
  }
  const name = declaration.field("name")?.text();
  if (name === undefined) {
    return [];
  }
  if (VALUE_KINDS.has(declaration.kind())) {
    return [{ ...base, name, node: declaration, space: "value" }];
  }
  if (TYPE_KINDS.has(declaration.kind())) {
    return [{ ...base, name, node: declaration, space: "type" }];
  }
  return BOTH_KINDS.has(declaration.kind()) ? [{ ...base, name, node: declaration, space: "both" }] : [];
}

// A specifier's two names: the one it reads and the one it exports, the same without `as`.
function specifierNames(specifier: SgNode<TSX>): { readonly local: string; readonly exported: string } {
  const local = specifier.field("name")?.text() ?? "";
  return { local, exported: specifier.field("alias")?.text() ?? local };
}

// The file's own export lists, `export { a, b as c }`: a re-export `from` a module exports another file's declaration.
const localSpecifiers = (top: SgNode<TSX>): readonly SgNode<TSX>[] =>
  top
    .children()
    .filter((statement) => statement.kind() === EXPORT_STATEMENT && statement.field("source") === null && statement.field("declaration") === null)
    .flatMap((statement) => statement.findAll({ rule: { kind: "export_specifier" } }));

// The names the file exports as its default or as the whole module: `export default x`, `export = x`, `export { x as default }`.
function defaultExported(top: SgNode<TSX>): ReadonlySet<string> {
  const assigned = top
    .children()
    .filter((statement) => statement.kind() === EXPORT_STATEMENT && statement.children().some((child) => ASSIGNING.has(child.kind())))
    .flatMap((statement) => statement.children().filter((child) => child.kind() === "identifier"))
    .map((name) => name.text());
  const named = localSpecifiers(top)
    .map(specifierNames)
    .filter(({ exported }) => exported === DEFAULT_KEYWORD)
    .map(({ local }) => local);
  return new Set([...assigned, ...named]);
}

// The files a module specifier may name: the path itself, with an extension, or a directory's index.
const MODULE_FILES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"] as const;

// Whether a re-export's `from`, read against the re-exporting file, names one of `sources`. A package specifier names
// no repository file, so it never matches: the order then finds nothing and the run refuses before it writes.
function namesSource(file: string, from: string, sources: readonly string[]): boolean {
  let target: string;
  try {
    target = planTarget(file, from);
  } catch {
    return false;
  }
  return MODULE_FILES.some((suffix) => sources.includes(`${target}${suffix}`));
}

// The export specifiers a `drop-export` order planned: the name read or exported, and the statement's module one of the
// order's sources, or, for a local `export { x }`, the row's own file. A same-named specifier of another module stays.
function plannedSpecifiers(top: SgNode<TSX>, file: string, order: EditOrder): readonly SgNode<TSX>[] {
  return top.findAll({ rule: { kind: "export_specifier" } }).filter((specifier) => {
    const { local, exported } = specifierNames(specifier);
    const source =
      specifier
        .ancestors()
        .find((node) => node.kind() === EXPORT_STATEMENT)
        ?.field("source") ?? null;
    const from = source === null ? undefined : stringText(source);
    const fromRow = source === null ? file === order.sources[0] : from !== undefined && namesSource(file, from, order.sources);
    return (local === order.name || exported === order.name) && fromRow;
  });
}

const surveyed = (row: Row, refusal: Refusal | null, detail = ""): Surveyed => ({ key: row.key, refusal, detail });

// What a row's declarations earn: a refusal by shape, or none.
function judgeShape(row: Row, declared: readonly Declared[], top: SgNode<TSX>): Surveyed {
  const name = row.name ?? "";
  if (declared.some((each) => each.isDefault) || defaultExported(top).has(name)) {
    return surveyed(row, "default-export", "the file's default export is it, and an importer names a default by any name");
  }
  const spaces = new Set(declared.map((each) => each.space));
  if (spaces.has("value") && spaces.has("type")) {
    return surveyed(row, "shares-name", "a value and a type share the name, and graph-sites plans the first declaration only");
  }
  if (row.disposition !== "unexport") {
    return surveyed(row, null);
  }
  if (!(declared.some((each) => each.exported) || localSpecifiers(top).some((specifier) => specifierNames(specifier).local === name))) {
    return surveyed(row, "not-exported", "nothing exports it");
  }
  const shared = declared.find(
    (each) =>
      each.exported && each.node.kind() === "variable_declarator" && (each.node.parent()?.findAll({ rule: { kind: "variable_declarator" } }).length ?? 0) > 1,
  );
  return shared === undefined ? surveyed(row, null) : surveyed(row, "shared-statement", `${shared.statement.text()} declares more than ${name}`);
}

function survey(top: SgNode<TSX>, file: string, tablePath: string): readonly Surveyed[] {
  const rows = readPlan(tablePath, readTable).filter((row) => row.path === file && row.name !== null && row.disposition !== "keep");
  if (rows.length === 0) {
    return [];
  }
  const declarations = top.children().flatMap(declaredIn);
  return rows.flatMap((row) => {
    const declared = declarations.filter((each) => each.name === row.name);
    return declared.length === 0 ? [] : [judgeShape(row, declared, top)];
  });
}

// The edits of one declaration order: every declaration of the name goes, or its statement loses `export `.
function declarationEdits(order: EditOrder, declared: readonly Declared[]): { readonly edits: readonly Edit[]; readonly removed: readonly SgNode<TSX>[] } {
  if (order.action === "unexport") {
    const edits = declared.flatMap((each) => {
      const held = each.statement.field("declaration");
      return each.exported && held !== null ? [{ startPos: each.statement.range().start.index, endPos: held.range().start.index, insertedText: "" }] : [];
    });
    return { edits, removed: [] };
  }
  const declarators = declared.filter((each) => each.node.kind() === "variable_declarator").map((each) => each.node);
  const statements = declared.filter((each) => each.node.kind() !== "variable_declarator").map((each) => statementDeletion(each.statement));
  return { edits: statements, removed: declarators };
}

// Every order's edits, and what each found. The workflow checks the counts against the report before any pass writes.
function edit(top: SgNode<TSX>, file: string, ordersParam: string): readonly Edit[] {
  const orders = parsePlan(ordersParam, readOrders).get(file) ?? [];
  const declarations = top.children().flatMap(declaredIn);
  const edits: Edit[] = [];
  const removed: SgNode<TSX>[] = [];
  const matched: Matched[] = [];
  for (const order of orders) {
    const { site, key, action } = order;
    if (action === "drop-export") {
      const specifiers = plannedSpecifiers(top, file, order);
      removed.push(...specifiers);
      matched.push({ site, key, action, matched: specifiers.length });
    } else {
      const declared = declarations.filter((each) => each.name === order.name);
      const own = declarationEdits(order, declared);
      edits.push(...own.edits);
      removed.push(...own.removed);
      matched.push({ site, key, action, matched: declared.length });
    }
    count("applied", action);
  }
  attach(
    KEYED,
    matched.map(({ site, key, action, matched: found }) => ({ site, key, action, matched: found })),
  );
  return [...edits, ...deleteMembers(removed)];
}

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const top = root.root();
  if (options.params["pass"] !== EDIT_PASS && options.params["pass"] !== CHECK_PASS) {
    attach(
      SURVEY_KEY,
      survey(top, file, options.params["table"] ?? DEFAULT_TABLE_FILE).map(({ key, refusal, detail }) => ({ key, refusal, detail })),
    );
    return Promise.resolve(null);
  }
  const edits = edit(top, file, options.params["orders"] ?? "[]");
  // The check pass only reports what each order found; the write pass runs once every order found exactly its sites.
  return Promise.resolve(edits.length === 0 || options.params["pass"] === CHECK_PASS ? null : top.commitEdits([...edits]));
});

export default codemod;
