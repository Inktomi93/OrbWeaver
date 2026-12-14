// What moves out of one source file, read from its syntax: each planned declaration, the private helpers only it reads,
// the imports the moved text needs, and the refusals the file's shape earns.
//
// - A helper is a top-level declaration of the same file that moved text reads. It travels when nothing that stays
//   reads it and nothing exports it; an exported one stays and the destination imports it; a private one that staying
//   code also reads is refused, since both sides would need it.
// - A top-level `if` that reads only leaving names and imports is a guard of the leaving code and travels with it: a
//   narrowing holds only in the module it sits in.
// - A planned name that staying code reads is read back: the destination exports it and the source imports it from
//   there. The join refuses it when the source may not import the destination.
// - A name is read when an identifier, a type name or a shorthand property spells it and no scope inside the moved
//   statement binds it. Type parameters of an enclosing declaration bind type names.
// - Every edit and every keyed site is computed from the parse the pass was handed, so the survey and the edit pass of
//   one tree agree.

import type { Edit, SgNode } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { deleteMembers, leadingComments, statementDeletion } from "../../lib/members.ts";
import { scopesOf } from "../../lib/scope.ts";
import { stringText } from "../../lib/syntax.ts";

type Node = SgNode<TSX>;

const EXPORT_STATEMENT = "export_statement";
const IMPORT_STATEMENT = "import_statement";
const IF_STATEMENT = "if_statement";
const DEFAULT_KEYWORD = "default";
const TYPE_KEYWORD = "type";
const VARIABLE_KINDS: ReadonlySet<string> = new Set(["lexical_declaration", "variable_declaration"]);
const NAMED_KINDS: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_signature",
  "class_declaration",
  "abstract_class_declaration",
  "interface_declaration",
  "type_alias_declaration",
  "enum_declaration",
  "internal_module",
]);
// The declarations that bind a type and no value: an importer of one must import it as a type.
const TYPE_KINDS: ReadonlySet<string> = new Set(["interface_declaration", "type_alias_declaration"]);
// The node kinds whose every name is read as a type: a name read only inside them can be imported as a type.
const TYPE_CONTEXTS: ReadonlySet<string> = new Set([
  "type_annotation",
  "type_arguments",
  "type_query",
  "type_parameters",
  "interface_declaration",
  "type_alias_declaration",
  "implements_clause",
  "extends_type_clause",
  "type_predicate_annotation",
  "asserts_annotation",
]);
// The node kinds that spell a name another declaration may bind: a value, a type and a shorthand member's value.
const NAME_KINDS = [{ kind: "identifier" }, { kind: "type_identifier" }, { kind: "shorthand_property_identifier" }] as const;

/** Why a planned declaration stays where it is. */
export const SOURCE_REFUSALS = ["key-moved", "default-export", "shared-statement", "renamed-export", "split-helper"] as const;
export type SourceRefusal = (typeof SOURCE_REFUSALS)[number];

/** One import binding the moved text reads, as the source file spells it. */
export interface NeededImport {
  readonly specifier: string;
  /** The imported name; `default` for a default import and `*` for a namespace import. */
  readonly imported: string;
  readonly local: string;
  readonly typeOnly: boolean;
}

/** One top-level statement and the names it declares. */
interface TopStatement {
  readonly node: Node;
  readonly declared: readonly string[];
  readonly exported: boolean;
  readonly isDefault: boolean;
  /** Whether it declares only a type. */
  readonly typeOnly: boolean;
}

/** One import binding of the file. */
interface ImportBinding extends NeededImport {
  readonly statement: Node;
  /** The specifier node, or the clause's identifier or namespace import. */
  readonly node: Node;
}

/** The parts of a file the survey reads. */
export interface SourceFile {
  readonly top: Node;
  readonly statements: readonly TopStatement[];
  readonly imports: ReadonlyMap<string, ImportBinding>;
  /** Each local `export { a, b as c }` specifier by the name it reads. */
  readonly exportLists: ReadonlyMap<string, readonly Node[]>;
  /** The names each top-level statement reads, by the statement's node id. */
  readonly reads: ReadonlyMap<number, ReadonlySet<string>>;
  /** The names each top-level statement reads at least once as a value, outside every type, by its node id. */
  readonly valueReads: ReadonlyMap<number, ReadonlySet<string>>;
}

// `declare` and a top-level `namespace` wrap the declaration they hold.
function unwrapped(node: Node): Node {
  const inner = node.children().find((child) => child.isNamed());
  return (node.kind() === "ambient_declaration" || node.kind() === "expression_statement") && inner !== undefined ? unwrapped(inner) : node;
}

// The kinds a destructuring declarator's name nests its bindings in.
const PATTERN_KINDS = new Set(["array_pattern", "object_pattern", "pair_pattern", "assignment_pattern", "object_assignment_pattern", "rest_pattern"]);

// The names a declarator's name binds: one identifier, or every binding of an array or object pattern.
function patternNames(name: Node): readonly string[] {
  if (name.kind() === "identifier" || name.kind() === "shorthand_property_identifier_pattern") {
    return [name.text()];
  }
  if (name.kind() === "pair_pattern") {
    const value = name.field("value");
    return value === null ? [] : patternNames(value);
  }
  if (name.kind() === "assignment_pattern" || name.kind() === "object_assignment_pattern") {
    const left = name.field("left");
    return left === null ? [] : patternNames(left);
  }
  return PATTERN_KINDS.has(name.kind()) ? name.children().flatMap(patternNames) : [];
}

function declaredNames(statement: Node): TopStatement {
  const exported = statement.kind() === EXPORT_STATEMENT;
  const isDefault = exported && statement.children().some((child) => child.kind() === DEFAULT_KEYWORD);
  const held = exported ? statement.field("declaration") : statement;
  if (held === null) {
    return { node: statement, declared: [], exported, isDefault, typeOnly: false };
  }
  const declaration = unwrapped(held);
  if (VARIABLE_KINDS.has(declaration.kind())) {
    const names = declaration
      .children()
      .filter((child) => child.kind() === "variable_declarator")
      .flatMap((declarator) => {
        const name = declarator.field("name");
        return name === null ? [] : patternNames(name);
      });
    return { node: statement, declared: names, exported, isDefault, typeOnly: false };
  }
  const name = NAMED_KINDS.has(declaration.kind()) ? declaration.field("name")?.text() : undefined;
  return { node: statement, declared: name === undefined ? [] : [name], exported, isDefault, typeOnly: TYPE_KINDS.has(declaration.kind()) };
}

function importBindings(statement: Node): readonly ImportBinding[] {
  const source = statement.field("source");
  const specifier = source === null ? undefined : stringText(source);
  if (specifier === undefined) {
    return [];
  }
  const statementType = statement.children().some((child) => child.kind() === TYPE_KEYWORD);
  const clause = statement.children().find((child) => child.kind() === "import_clause");
  return (clause?.children() ?? []).flatMap((part): ImportBinding[] => {
    if (part.kind() === "identifier") {
      return [{ specifier, imported: DEFAULT_KEYWORD, local: part.text(), typeOnly: statementType, statement, node: part }];
    }
    if (part.kind() === "namespace_import") {
      const local = part.children().find((child) => child.kind() === "identifier");
      return local === undefined ? [] : [{ specifier, imported: "*", local: local.text(), typeOnly: statementType, statement, node: part }];
    }
    if (part.kind() !== "named_imports") {
      return [];
    }
    return part
      .children()
      .filter((child) => child.kind() === "import_specifier")
      .flatMap((node) => {
        const imported = node.field("name")?.text();
        const local = node.field("alias")?.text() ?? imported;
        const typeOnly = statementType || node.children().some((child) => child.kind() === TYPE_KEYWORD);
        return imported === undefined || local === undefined ? [] : [{ specifier, imported, local, typeOnly, statement, node }];
      });
  });
}

// The type parameter names the declarations around `site` bind, up to and including `within`.
function typeParameters(site: Node, within: Node): ReadonlySet<string> {
  const names = new Set<string>();
  for (const at of [site, ...site.ancestors()]) {
    for (const parameter of at.field("type_parameters")?.children() ?? []) {
      const name = parameter.kind() === "type_parameter" ? parameter.field("name")?.text() : undefined;
      if (name !== undefined) {
        names.add(name);
      }
    }
    if (at.id() === within.id()) {
      break;
    }
  }
  return names;
}

const inside = (node: Node, statement: Node): boolean => {
  const { start, end } = statement.range();
  const at = node.range();
  return at.start.index >= start.index && at.end.index <= end.index;
};

// Whether `site` reads a top-level name: no scope inside `statement` binds it. A declaration's own name is bound by the
// statement itself, so a recursive call reads nothing outside it.
function readsTopLevel(site: Node, statement: Node): boolean {
  const name = site.text();
  if (site.kind() === "type_identifier") {
    return !typeParameters(site, statement).has(name);
  }
  for (const scope of scopesOf(site)) {
    const binding = scope.find((each) => each.name === name);
    if (binding !== undefined) {
      return !inside(binding.node, statement) || binding.node.id() === site.id();
    }
  }
  return true;
}

// Whether `node` is its parent's `name` field, directly or as a binding nested in a destructuring pattern there. The
// field's type follows the parent's kind, which a bare parent leaves open.
function isNameOf(node: SgNode<TSX>): boolean {
  let at: SgNode<TSX> = node;
  let parent: SgNode<TSX> | null = node.parent();
  while (parent !== null && PATTERN_KINDS.has(parent.kind())) {
    at = parent;
    parent = parent.parent();
  }
  const name: SgNode<TSX> | null = parent === null ? null : parent.field("name");
  return name !== null && name.id() === at.id();
}

// A declaration's own name nodes: they bind, they do not read.
function ownNames(statement: TopStatement): ReadonlySet<number> {
  return new Set(
    statement.node
      .findAll({ rule: { any: [{ kind: "identifier" }, { kind: "type_identifier" }] } })
      .filter((node) => statement.declared.includes(node.text()) && isNameOf(node))
      .map((node) => node.id()),
  );
}

// Whether `site` reads its name as a type: a type name, or any name inside a type up to its statement.
function readAsType(site: Node, statement: Node): boolean {
  if (site.kind() === "type_identifier") {
    return true;
  }
  for (let at = site.parent(); at !== null && at.id() !== statement.id(); at = at.parent()) {
    if (TYPE_CONTEXTS.has(at.kind())) {
      return true;
    }
  }
  return TYPE_CONTEXTS.has(statement.kind());
}

// The top-level names `statement` reads, and those of them it reads at least once as a value.
function namesRead(statement: TopStatement, top: ReadonlySet<string>): { readonly all: ReadonlySet<string>; readonly values: ReadonlySet<string> } {
  const own = ownNames(statement);
  const all = new Set<string>();
  const values = new Set<string>();
  for (const site of statement.node.findAll({ rule: { any: [...NAME_KINDS] } })) {
    const name = site.text();
    if (top.has(name) && !own.has(site.id()) && readsTopLevel(site, statement.node)) {
      all.add(name);
      if (!readAsType(site, statement.node)) {
        values.add(name);
      }
    }
  }
  return { all, values };
}

// The specifiers of a local `export { a, b as c }` list, by the name each reads.
function exportListOf(statement: Node): readonly (readonly [string, Node])[] {
  if (statement.kind() !== EXPORT_STATEMENT || statement.field("declaration") !== null || statement.field("source") !== null) {
    return [];
  }
  return statement.findAll({ rule: { kind: "export_specifier" } }).map((specifier) => [specifier.field("name")?.text() ?? "", specifier] as const);
}

/** The parts of a parsed file the survey and the edit pass read. */
export function readSource(top: Node): SourceFile {
  const statements: TopStatement[] = [];
  const imports = new Map<string, ImportBinding>();
  const exportLists = new Map<string, Node[]>();
  for (const child of top.children().filter((each) => each.isNamed() && each.kind() !== "comment")) {
    if (child.kind() === IMPORT_STATEMENT) {
      for (const binding of importBindings(child)) {
        imports.set(binding.local, binding);
      }
      continue;
    }
    for (const [local, specifier] of exportListOf(child)) {
      exportLists.set(local, [...(exportLists.get(local) ?? []), specifier]);
    }
    statements.push(declaredNames(child));
  }
  const names = new Set([...statements.flatMap(({ declared }) => declared), ...imports.keys()]);
  // `export { a } from "./x.ts"` names `a` in another module and reads no binding of this file.
  const read = new Map(
    statements.map(
      (statement) =>
        [
          statement.node.id(),
          statement.node.field("source") === null ? namesRead(statement, names) : { all: new Set<string>(), values: new Set<string>() },
        ] as const,
    ),
  );
  const reads = new Map([...read].map(([id, { all }]) => [id, all] as const));
  const valueReads = new Map([...read].map(([id, { values }]) => [id, values] as const));
  return { top, statements, imports, exportLists, reads, valueReads };
}

/** One planned declaration in its file. */
export interface PlannedName {
  readonly row: string;
  readonly name: string;
}

/** What a survey reports for one planned declaration. */
export interface SurveyedRow {
  readonly row: string;
  readonly refusal: SourceRefusal | null;
  readonly detail: string;
}

/** What moves out of one file to one destination: the statements, the imports they need, and what stays exported. */
export interface Departure {
  readonly rows: readonly SurveyedRow[];
  /** Every name that leaves, planned and helper. */
  readonly names: readonly string[];
  /** The names the destination must export: the planned names the source exported or reads back. */
  readonly exported: readonly string[];
  /** Planned names a staying statement reads, which the source imports from the destination, a type-only one as a type,
   *  with the staying declarations that read each. */
  readonly readBack: readonly { readonly name: string; readonly typeOnly: boolean; readonly readers: readonly string[] }[];
  readonly text: string;
  /** The leaving names a value declaration binds. */
  readonly values: readonly string[];
  readonly imports: readonly NeededImport[];
  /** Helpers that stay and that the destination imports from the source, a type-only one as a type; `exported` when the
   *  source already exports it, so a door may name it. */
  readonly kept: readonly { readonly name: string; readonly typeOnly: boolean; readonly exported: boolean }[];
  /** Helpers both sides read, which stay: each gains `export`, since a kept helper's signature may name it. */
  readonly shared: readonly string[];
  /** The source's file header when every declaration leaves, so the file is deleted and its header travels with them;
   *  empty otherwise. */
  readonly header: string;
  /** The local names whose import the source drops, because only leaving text read them. */
  readonly droppedImports: readonly string[];
}

const refused = (row: PlannedName, refusal: SourceRefusal, detail: string): SurveyedRow => ({ row: row.row, refusal, detail });

function statementsOf(source: SourceFile, name: string): readonly TopStatement[] {
  return source.statements.filter((statement) => statement.declared.includes(name));
}

// The refusal a planned name's own statements earn, by shape, or null.
function shapeRefusal(source: SourceFile, row: PlannedName, planned: ReadonlySet<string>): SurveyedRow | null {
  const own = statementsOf(source, row.name);
  if (own.length === 0) {
    return refused(row, "key-moved", `the file declares no ${row.name}`);
  }
  if (own.some(({ isDefault }) => isDefault) || source.exportLists.get(row.name)?.some((node) => node.field("alias")?.text() === DEFAULT_KEYWORD) === true) {
    return refused(row, "default-export", "an importer names a default export by any name");
  }
  const shared = own.find(({ declared }) => declared.some((name) => !planned.has(name)));
  if (shared !== undefined) {
    return refused(row, "shared-statement", `${shared.node.text().split("\n")[0] ?? ""} declares more than the plan moves`);
  }
  const renamed = source.exportLists.get(row.name)?.find((node) => node.field("alias") !== null);
  return renamed === undefined ? null : refused(row, "renamed-export", `${renamed.text()} exports it under another name`);
}

const isExported = (source: SourceFile, statement: TopStatement): boolean =>
  statement.exported || statement.declared.some((name) => source.exportLists.has(name));

// An `export { a }` list or an `export ... from` re-export: the survey drops a moved name's specifier, so it is no reader.
const isExportList = (statement: TopStatement): boolean => statement.node.children().some((child) => child.kind() === "export_clause");

// The helpers `moving` reads, followed to a fixed point: a private one joins it with every statement that declares it,
// so an overloaded helper keeps its signatures; an exported or shared one stays, and only a name moving text reads is
// kept for the destination to import.
function withHelpers(source: SourceFile, moving: Set<TopStatement>, shared: ReadonlySet<string>): ReadonlySet<string> {
  const kept = new Set<string>();
  for (let pending = [...moving]; pending.length > 0; ) {
    const names = pending.flatMap((statement) => [...(source.reads.get(statement.node.id()) ?? [])]);
    pending = [];
    for (const name of names) {
      const helpers = statementsOf(source, name).filter((statement) => !moving.has(statement));
      if (helpers.length === 0) {
        continue;
      }
      // A statement that declares several names (a destructuring, `const a = 1, b = 2`) stays whole when any one is shared.
      if (helpers.some((helper) => isExported(source, helper) || helper.declared.some((each) => shared.has(each)))) {
        kept.add(name);
      } else {
        for (const helper of helpers) {
          moving.add(helper);
          pending.push(helper);
        }
      }
    }
  }
  return kept;
}

// Each leaving planned name a staying statement reads, by name, with the readers for the join's refusal.
function stayingReads(source: SourceFile, rows: readonly PlannedName[], moving: ReadonlySet<TopStatement>): ReadonlyMap<string, readonly string[]> {
  const readers = new Map<string, string[]>();
  for (const statement of source.statements.filter((each) => !(moving.has(each) || isExportList(each)))) {
    const read = source.reads.get(statement.node.id()) ?? new Set<string>();
    for (const row of rows.filter(({ name }) => read.has(name) && statementsOf(source, name).some((each) => moving.has(each)))) {
      readers.set(row.name, [...(readers.get(row.name) ?? []), statement.declared.join(", ") || "a top-level statement"]);
    }
  }
  return readers;
}

// A top-level `if` that reads only what leaves, or what the file imports, is a guard of the leaving code: one that
// narrows a leaving helper (`if (row === undefined) throw ...`) narrows it only in the module it sits in, so it travels
// with the helper. Any other top-level statement is an effect of its own module, and stays.
function withGuards(source: SourceFile, moving: Set<TopStatement>): void {
  const leaving = new Set([...moving].flatMap(({ declared }) => declared));
  for (const statement of source.statements) {
    const read = [...(source.reads.get(statement.node.id()) ?? [])];
    const own = read.filter((name) => !source.imports.has(name));
    if (!moving.has(statement) && statement.node.kind() === IF_STATEMENT && own.length > 0 && own.every((name) => leaving.has(name))) {
      moving.add(statement);
    }
  }
}

// The helpers both sides need: a helper the move would take that a staying statement still reads stays, shared, and the
// destination imports it. The closure is redrawn around each until no staying statement reads a leaving helper.
function sharedHelpers(
  source: SourceFile,
  planned: readonly TopStatement[],
): { readonly moving: Set<TopStatement>; readonly kept: ReadonlySet<string>; readonly shared: ReadonlySet<string> } {
  const plannedNames = new Set(planned.flatMap(({ declared }) => declared));
  const shared = new Set<string>();
  while (true) {
    const moving = new Set(planned);
    const kept = withHelpers(source, moving, shared);
    withGuards(source, moving);
    const leaving = new Set([...moving].flatMap(({ declared }) => declared).filter((name) => !plannedNames.has(name)));
    const read = source.statements
      .filter((statement) => !(moving.has(statement) || isExportList(statement)))
      .flatMap((statement) => [...(source.reads.get(statement.node.id()) ?? [])].filter((name) => leaving.has(name)));
    if (read.length === 0) {
      return { moving, kept, shared };
    }
    for (const name of read) {
      shared.add(name);
    }
  }
}

/** The text of a moved statement with the comments directly above it, `export` given to a planned name the source exported. */
function movedText(statement: TopStatement, exported: boolean): string {
  const comments = leadingComments(statement.node).map((comment) => comment.text());
  const text = statement.node.text();
  const body = exported && statement.node.kind() !== EXPORT_STATEMENT ? `export ${text}` : text;
  return [...comments, body].join("\n");
}

// The moved statements in source order. Neighbours in the source keep the line breaks between them, so overloads stay
// together; any other pair is parted by one blank line.
function joinedText(source: SourceFile, ordered: readonly TopStatement[], exported: readonly string[]): string {
  return ordered
    .map((statement, index) => {
      const text = movedText(statement, statement.declared.some((name) => exported.includes(name)) && !statement.exported);
      const before = ordered[index - 1];
      if (before === undefined) {
        return text;
      }
      const adjacent = source.statements.indexOf(statement) === source.statements.indexOf(before) + 1;
      const gap = (leadingComments(statement.node)[0] ?? statement.node).range().start.line - before.node.range().end.line;
      return `${adjacent && gap === 1 ? "\n" : "\n\n"}${text}`;
    })
    .join("");
}

/**
 * The departure of `rows` from `source` to one destination, or the refusals that keep every row of it in place: one
 * refused row refuses the group, since the rest may read it.
 */
export function departureOf(source: SourceFile, rows: readonly PlannedName[]): Departure {
  const planned = new Set(rows.map((row) => row.name));
  const shaped = rows.flatMap((row) => shapeRefusal(source, row, planned) ?? []);
  const { moving, kept, shared } = sharedHelpers(source, shaped.length > 0 ? [] : rows.flatMap((row) => statementsOf(source, row.name)));
  if (shaped.length > 0) {
    const first = new Map(shaped.map((each) => [each.row, each] as const));
    return {
      rows: rows.map((row) => first.get(row.row) ?? refused(row, "split-helper", "another planned declaration of its group was refused")),
      names: [],
      exported: [],
      readBack: [],
      text: "",
      values: [],
      imports: [],
      kept: [],
      shared: [],
      header: "",
      droppedImports: [],
    };
  }
  const ordered = source.statements.filter((statement) => moving.has(statement));
  const readBack = [...stayingReads(source, rows, moving)].map(([name, readers]) => ({
    name,
    typeOnly: statementsOf(source, name).every((statement) => statement.typeOnly),
    readers,
  }));
  const exported = rows
    .filter((row) => readBack.some(({ name }) => name === row.name) || statementsOf(source, row.name).some((statement) => isExported(source, statement)))
    .map((row) => row.name);
  const names = ordered.flatMap(({ declared }) => declared);
  const read = new Set(ordered.flatMap((statement) => [...(source.reads.get(statement.node.id()) ?? [])]));
  // a name the moving text reads only as a type, `typeof` included, is imported as a type
  const readAsValue = new Set([...moving].flatMap((statement) => [...(source.valueReads.get(statement.node.id()) ?? [])]));
  const imports = [...source.imports.values()]
    .filter((binding) => read.has(binding.local))
    .map(({ specifier, imported, local, typeOnly }) => ({ specifier, imported, local, typeOnly: typeOnly || !readAsValue.has(local) }));
  return {
    rows: rows.map((row) => ({ row: row.row, refusal: null, detail: "" })),
    names,
    exported,
    readBack,
    text: joinedText(source, ordered, exported),
    imports,
    values: ordered.filter((statement) => !statement.typeOnly).flatMap(({ declared }) => declared),
    kept: [...kept].map((name) => ({
      name,
      typeOnly: statementsOf(source, name).every((statement) => statement.typeOnly) || !readAsValue.has(name),
      exported: statementsOf(source, name).some((statement) => isExported(source, statement)),
    })),
    shared: [...shared],
    header: source.statements.every((statement) => moving.has(statement) || statement.declared.length === 0) ? fileHeader(source) : "",
    droppedImports: imports.filter(({ local }) => !stillReadBy(source, moving).has(local)).map(({ local }) => local),
  };
}

/**
 * One source's departures to several destinations as one departure, for {@link departureEdits}: edits computed per group
 * on one text would give a helper both groups keep `export` twice, and would part neighbouring deletions into
 * overlapping spans.
 */
export function joinedDepartures(departures: readonly Departure[]): Departure {
  const byName = <T extends { readonly name: string }>(entries: readonly T[]): readonly T[] => [
    ...new Map(entries.map((entry) => [entry.name, entry])).values(),
  ];
  return {
    rows: departures.flatMap(({ rows }) => rows),
    names: [...new Set(departures.flatMap(({ names }) => names))],
    exported: [...new Set(departures.flatMap(({ exported }) => exported))],
    readBack: byName(departures.flatMap(({ readBack }) => readBack)),
    text: "",
    values: [...new Set(departures.flatMap(({ values }) => values))],
    imports: [...new Map(departures.flatMap(({ imports }) => imports).map((each) => [each.local, each])).values()],
    kept: byName(departures.flatMap(({ kept }) => kept)),
    shared: [...new Set(departures.flatMap(({ shared }) => shared))],
    header: "",
    droppedImports: [...new Set(departures.flatMap(({ droppedImports }) => droppedImports))],
  };
}

// The comments that open the file above its first statement, less the doc block directly above that statement, which
// travels with it.
function fileHeader(source: SourceFile): string {
  const children = source.top.children();
  const first = children.findIndex((child) => child.isNamed() && child.kind() !== "comment");
  const opening = (first === -1 ? children : children.slice(0, first)).filter((child) => child.kind() === "comment");
  const attached = new Set(children[first] === undefined ? [] : leadingComments(children[first]).map((comment) => comment.id()));
  return opening
    .filter((comment) => !attached.has(comment.id()))
    .map((comment) => comment.text())
    .join("\n");
}

const NEWLINE = 0x0a;

// Deletions of neighbouring statements share the line break between them; one span takes the run. A span that opens
// the file also takes the blank lines after it, so the file does not start with them.
function merged(deletions: readonly Edit[], bytes: Uint8Array): readonly Edit[] {
  const spans: Edit[] = [];
  for (const edit of deletions.toSorted((a, b) => a.startPos - b.startPos)) {
    const last = spans.at(-1);
    if (last !== undefined && edit.startPos <= last.endPos) {
      spans[spans.length - 1] = { ...last, endPos: Math.max(last.endPos, edit.endPos) };
    } else {
      spans.push(edit);
    }
  }
  return spans.map((span) => {
    let end = span.endPos;
    while (span.startPos === 0 && bytes[end] === NEWLINE) {
      end += 1;
    }
    return { ...span, endPos: end };
  });
}

// The statements a departure takes: those that declare a leaving name, and the guards that travel with them.
function movingOf(source: SourceFile, departure: Departure): ReadonlySet<TopStatement> {
  const leaving = new Set(departure.names);
  const moving = new Set(source.statements.filter((statement) => statement.declared.some((name) => leaving.has(name))));
  withGuards(source, moving);
  return moving;
}

// Every name a statement that stays reads.
const stillReadBy = (source: SourceFile, moving: ReadonlySet<TopStatement>): ReadonlySet<string> =>
  new Set(source.statements.filter((statement) => !moving.has(statement)).flatMap((statement) => [...(source.reads.get(statement.node.id()) ?? [])]));

/** The import specifiers a departure deletes, named ones on their own, and the import statements it deletes whole. */
export function departingImports(source: SourceFile, departure: Departure): { readonly named: readonly Node[]; readonly whole: readonly Node[] } {
  const moving = movingOf(source, departure);
  const staying = source.statements.filter((statement) => !moving.has(statement));
  const stillRead = new Set(staying.flatMap((statement) => [...(source.reads.get(statement.node.id()) ?? [])]));
  const unread = [...source.imports.values()].filter(
    (binding) => departure.imports.some((each) => each.local === binding.local) && !stillRead.has(binding.local),
  );
  // A named specifier goes on its own; a default or namespace binding goes only with its whole statement.
  const named = unread.filter(({ node }) => node.kind() === "import_specifier").map(({ node }) => node);
  const whole = [...new Set(unread.filter(({ node }) => node.kind() !== "import_specifier").map(({ statement }) => statement))].filter((statement) =>
    [...source.imports.values()].filter((binding) => binding.statement.id() === statement.id()).every((binding) => unread.includes(binding)),
  );
  return { named, whole };
}

/**
 * The edits that take `departure` out of `source`: its statements with their comments, its export-list specifiers, and
 * every import specifier only the moved text read. `joined` holds the ids of import specifiers an import edit of the
 * same file already rewrites: those stay out of the deletions, and a statement whose every specifier it holds is kept.
 */
export function departureEdits(source: SourceFile, departure: Departure, joined: ReadonlySet<number> = new Set()): readonly Edit[] {
  const leaving = new Set(departure.names);
  const moved = movingOf(source, departure);
  const moving = source.statements.filter((statement) => moved.has(statement));
  const staying = source.statements.filter((statement) => !moved.has(statement));
  const specifiers = [...leaving].flatMap((name) => source.exportLists.get(name) ?? []);
  const departing = departingImports(source, departure);
  const named = departing.named.filter((node) => !joined.has(node.id()));
  const whole = departing.whole.filter((statement) => {
    const listed = statement.findAll({ rule: { kind: "import_specifier" } });
    return listed.length === 0 || !listed.every((node) => joined.has(node.id()));
  });
  // A kept helper the destination imports must be exported, and so must a shared one its signature may name; a private
  // one gains the keyword where it stands.
  const kept = new Set([...departure.kept.map(({ name }) => name), ...departure.shared]);
  const exporting = staying
    .filter((statement) => statement.declared.some((name) => kept.has(name)) && !isExported(source, statement))
    .map(({ node }) => ({ startPos: node.range().start.index, endPos: node.range().start.index, insertedText: "export " }));
  return [
    ...exporting,
    ...merged(
      [
        ...moving.map(({ node }) => statementDeletion(node)),
        ...whole.map((statement) => statementDeletion(statement)),
        ...deleteMembers([...specifiers, ...named.filter((node) => !whole.some((statement) => inside(node, statement)))]),
      ],
      new TextEncoder().encode(source.top.text()),
    ),
  ];
}
