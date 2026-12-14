// Moves top-level declarations between files in four passes the workflow runs (`workflow.ts` beside this file).
//
// - `survey` reads each planned source file: what leaves for each destination, or why it stays.
// - `scan` reads every file's imports, named re-exports, `*` re-exports and dynamic imports that name a moved name.
// - `key` keys every site of a moved name the run reaches, as `pnpm unwired graph-sites` keys it, and edits nothing.
// - `edit` applies the joined orders: a source loses its moved statements, its export-list specifiers and the imports
//   only they read, and imports any moved name its staying code still reads; a destination gains the text and its
//   imports; a re-export of a moved name goes.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode, TransformData } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { deleteMembers, leadingComments } from "../../lib/members.ts";
import type { PlanReader } from "../../lib/plan.ts";
import { isRecord, parsePlan, planEntries, planList, planValue } from "../../lib/plan.ts";
import { KEYED } from "../../lib/positions.ts";
import { scopesOf } from "../../lib/scope.ts";
import { SiteKeys } from "../../lib/site-key.ts";
import { stringText } from "../../lib/syntax.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { resolveModule } from "./modules.ts";
import type { FileOrders, ImportLine, KeyOrder, ScannedStatement, StatementName, SurveyedGroup } from "./moves.ts";
import { groupsOf, readMovesFile, renderImports } from "./moves.ts";
import { DEFAULT_PLAN_FILE, SCAN_KEY, SURVEY_KEY } from "./plan-file.ts";
import type { Departure, SourceFile } from "./source.ts";
import { departingImports, departureEdits, departureOf, joinedDepartures, readSource } from "./source.ts";

type Node = SgNode<TSX>;

const PROGRAM: RuleConfig<TSX> = { rule: { kind: "program" } };

/** Every file: the plan, the names or the orders decide which ones the pass reads. */
export const getSelector: GetSelector<TSX> = () => PROGRAM;

const TYPE_KEYWORD = "type";

// --- survey ---------------------------------------------------------------------------------------------------------

function survey(top: Node, file: string, plan: string): readonly SurveyedGroup[] {
  const groups = groupsOf(readMovesFile(plan)).get(file);
  if (groups === undefined) {
    return [];
  }
  const source = readSource(top);
  return [...groups].map(([to, moves]) => ({
    file,
    to,
    departure: departureOf(
      source,
      moves.map(({ row, name }) => ({ row, name })),
    ),
  }));
}

// --- scan -----------------------------------------------------------------------------------------------------------

const isTypeOnly = (node: Node): boolean => node.children().some((child) => child.kind() === TYPE_KEYWORD);

function specifierNames(statement: Node, kind: "import_specifier" | "export_specifier"): readonly StatementName[] {
  const statementType = isTypeOnly(statement);
  return statement.findAll({ rule: { kind } }).flatMap((specifier) => {
    const imported = specifier.field("name")?.text();
    return imported === undefined ? [] : [{ imported, local: specifier.field("alias")?.text() ?? imported, typeOnly: statementType || isTypeOnly(specifier) }];
  });
}

// Each module statement of the file that names a watched name, and every `*` re-export, which may carry one.
function moduleStatements(top: Node, file: string): readonly Omit<ScannedStatement, "target">[] {
  const found: Omit<ScannedStatement, "target">[] = [];
  for (const statement of top.children()) {
    const source = statement.field("source");
    const specifier = source === null ? undefined : stringText(source);
    if (specifier === undefined) {
      continue;
    }
    if (statement.kind() === "import_statement") {
      found.push({ file, kind: "import", specifier, names: specifierNames(statement, "import_specifier") });
    } else if (statement.kind() === "export_statement") {
      const star = statement.children().some((child) => child.kind() === "*");
      found.push({ file, kind: star ? "export-star" : "export", specifier, names: star ? [] : specifierNames(statement, "export_specifier") });
    }
  }
  return [...found, ...dynamicImports(top, file)];
}

// Each `const { a } = await import("x")`: the keys it destructures are the names it imports.
function dynamicImports(top: Node, file: string): readonly Omit<ScannedStatement, "target">[] {
  const found: Omit<ScannedStatement, "target">[] = [];
  const dynamic = top.findAll({
    rule: {
      kind: "variable_declarator",
      has: { field: "value", kind: "await_expression", has: { kind: "call_expression", has: { field: "function", kind: "import" } } },
    },
  });
  for (const declarator of dynamic) {
    const argument = declarator.find({ rule: { kind: "arguments" } })?.find({ rule: { kind: "string" } });
    const specifier = argument === undefined || argument === null ? undefined : stringText(argument);
    const keys =
      declarator.field("name")?.findAll({ rule: { any: [{ kind: "shorthand_property_identifier_pattern" }, { kind: "property_identifier" }] } }) ?? [];
    if (specifier !== undefined) {
      found.push({ file, kind: "dynamic", specifier, names: keys.map((key) => ({ imported: key.text(), local: key.text(), typeOnly: false })) });
    }
  }
  return found;
}

function scan(top: Node, file: string, watched: ReadonlySet<string>): readonly ScannedStatement[] {
  return moduleStatements(top, file)
    .filter(({ kind, names }) => kind === "export-star" || names.some(({ imported }) => watched.has(imported)))
    .map((statement) => ({ ...statement, target: resolveModule(file, statement.specifier) }));
}

// --- key ------------------------------------------------------------------------------------------------------------

const NAME_KINDS = [{ kind: "identifier" }, { kind: "type_identifier" }, { kind: "shorthand_property_identifier" }] as const;

// Whether `site` reads the top-level binding of `local`: the nearest scope that binds the name is the file's own, or
// none does, as for a type name or a type-only import.
function readsTop(site: Node, local: string): boolean {
  const scopes = scopesOf(site);
  const nearest = scopes.findIndex((scope) => scope.some((each) => each.name === local));
  return nearest === -1 || nearest === scopes.length - 1;
}

const byStart = (a: Node, b: Node): number => a.range().start.index - b.range().start.index;

// Each site of one keyed name in source order: a declaration is keyed by its row key, every other site by its site key.
function keyedSites(top: Node, file: string, order: KeyOrder): readonly { readonly site: string; readonly row: string }[] {
  const keys = new SiteKeys(file);
  const sites = top.findAll({ rule: { any: [...NAME_KINDS] } }).filter((node) => node.text() === order.local);
  // A specifier is keyed at the name it reads, never at its alias; any other site must read the top-level binding.
  const own = sites.filter((node) => {
    const parent = node.parent();
    const specifier = parent?.kind() === "import_specifier" || parent?.kind() === "export_specifier";
    return specifier ? parent.field("alias")?.id() !== node.id() : readsTop(node, order.local);
  });
  return own.toSorted(byStart).map((node) => {
    const key = keys.keyOf(node);
    return { site: order.declares && key.includes("#declaration#") ? `${file}:${order.local}` : key, row: order.row };
  });
}

// --- edit -----------------------------------------------------------------------------------------------------------

// The specifiers of a re-export or import a drop order names: the name, from a module the order's sources hold.
function dropped(top: Node, file: string, drops: FileOrders["drops"]): readonly Node[] {
  return top.children().flatMap((statement) => {
    const source = statement.field("source");
    const specifier = source === null ? undefined : stringText(source);
    const target = specifier === undefined ? null : resolveModule(file, specifier);
    const from = statement.kind() === "import_statement" ? "import" : "export";
    return target === null
      ? []
      : statement
          .findAll({ rule: { kind: `${from}_specifier` } })
          .filter((node) => drops.some((drop) => drop.from === from && drop.sources.includes(target) && node.field("name")?.text() === drop.name));
  });
}

const fromModule = (statement: Node, specifier: string | undefined): boolean => stringText(statement.field("source") ?? statement) === specifier;
const bindingsOf = (statement: Node): readonly Node[] => statement.findAll({ rule: { kind: "import_specifier" } });
const localOf = (specifier: Node): string | undefined => specifier.field("alias")?.text() ?? specifier.field("name")?.text();
const specifierText = (line: ImportLine): string => (line.imported === line.local ? line.local : `${line.imported} as ${line.local}`);
const isNamed = ({ imported }: ImportLine): boolean => imported !== "default" && imported !== "*";

// A value the module's `import type` already binds as a type: that statement becomes a value import, its other names
// marked inline `type`, so the name is bound once. Null when no such statement binds one of `lines`.
function promotedTypeImport(imports: readonly Node[], lines: readonly ImportLine[]): Edit | null {
  if (lines[0]?.typeOnly === true) {
    return null;
  }
  const specifier = lines[0]?.specifier;
  const locals = new Set(lines.map(({ local }) => local));
  const statement = imports.find((each) => isTypeOnly(each) && fromModule(each, specifier) && bindingsOf(each).some((node) => locals.has(localOf(node) ?? "")));
  if (statement === undefined || !lines.every(isNamed)) {
    return null;
  }
  const bound = new Set(bindingsOf(statement).map(localOf));
  const held = bindingsOf(statement).map((node) => (locals.has(localOf(node) ?? "") ? node.text() : `type ${node.text()}`));
  const added = lines.filter(({ local }) => !bound.has(local)).map(specifierText);
  return statement.replace(`import { ${[...held, ...added].join(", ")} } from ${statement.field("source")?.text() ?? `"${specifier ?? ""}"`};`);
}

// The edit that joins `lines` into the module's import of the same kind, written without the specifiers `drops` removes so
// one edit covers the list, with those specifiers' ids added to `joined`; null when no such import has a named list.
function joinedImport(imports: readonly Node[], lines: readonly ImportLine[], drops: readonly Node[], joined: Set<number>): Edit | null | "nothing" {
  const typeOnly = lines[0]?.typeOnly === true;
  const existing = imports.find((statement) => fromModule(statement, lines[0]?.specifier) && isTypeOnly(statement) === typeOnly);
  const list = existing?.find({ rule: { kind: "named_imports" } });
  if (list === undefined || list === null || !lines.every(isNamed)) {
    return null;
  }
  const specifiers = list.findAll({ rule: { kind: "import_specifier" } });
  const leaving = specifiers.filter((node) => drops.some((drop) => drop.id() === node.id()));
  const held = specifiers.filter((node) => !leaving.includes(node)).map((node) => node.text());
  const added = lines.map(specifierText).filter((text) => !held.includes(text));
  if (added.length === 0) {
    return "nothing";
  }
  for (const node of leaving) {
    joined.add(node.id());
  }
  return list.replace(`{ ${[...held, ...added].join(", ")} }`);
}

// The edits that bring `lines` into a file: each joins an import of the same module and kind, or a new statement goes
// after the last import, or at the top. A type a value import of the module already binds arrives with it, and a value
// an `import type` binds promotes that statement. `joined` collects the ids of the specifiers a joined list drops,
// which the caller then leaves out of its own deletions.
function importEdits(top: Node, lines: readonly ImportLine[], drops: readonly Node[], joined: Set<number>): readonly Edit[] {
  const imports = top.children().filter((child) => child.kind() === "import_statement");
  const fresh: ImportLine[] = [];
  const edits: Edit[] = [];
  for (const group of Map.groupBy(lines, (line) => `${String(line.typeOnly)}\n${line.specifier}`).values()) {
    const wanted = unboundLines(imports, group);
    const change = wanted.length === 0 ? "nothing" : (promotedTypeImport(imports, wanted) ?? joinedImport(imports, wanted, drops, joined));
    if (change === null) {
      fresh.push(...wanted);
    } else if (change !== "nothing") {
      edits.push(change);
    }
  }
  return fresh.length > 0 ? [...edits, freshImports(imports, fresh)] : edits;
}

// The lines of one module and kind still to bind: a type a value import of the module already binds arrives with it.
function unboundLines(imports: readonly Node[], group: readonly ImportLine[]): readonly ImportLine[] {
  if (group[0]?.typeOnly !== true) {
    return group;
  }
  const valueBound = new Set(
    imports
      .filter((statement) => !isTypeOnly(statement) && fromModule(statement, group[0]?.specifier))
      .flatMap((statement) => bindingsOf(statement).map(localOf)),
  );
  return group.filter(({ local }) => !valueBound.has(local));
}

// New import statements after the last import, or at the top.
function freshImports(imports: readonly Node[], fresh: readonly ImportLine[]): Edit {
  const last = imports.at(-1);
  const at = last === undefined ? 0 : last.range().end.index;
  return { startPos: at, endPos: at, insertedText: last === undefined ? `${renderImports(fresh)}\n\n` : `\n${renderImports(fresh)}` };
}

// Where arriving text goes: before the first statement past the imports that names an arriving declaration, with the
// comments directly above it, so a value that statement reads as the module loads is declared first; null for the end.
function arrivalAt(top: Node, names: ReadonlySet<string>): number | null {
  const reader = top
    .children()
    .find(
      (child) =>
        child.kind() !== "import_statement" &&
        child.kind() !== "comment" &&
        child.findAll({ rule: { kind: "identifier" } }).some((identifier) => names.has(identifier.text())),
    );
  return reader === undefined ? null : (leadingComments(reader)[0] ?? reader).range().start.index;
}

// The edit that brings arriving text in: before its first reader, else at the file's end.
function arrivalEdit(top: Node, arrives: NonNullable<FileOrders["arrives"]>): Edit {
  const at = arrivalAt(top, new Set(arrives.names));
  const end = top.range().end.index;
  return at === null
    ? { startPos: end, endPos: end, insertedText: `${top.text().endsWith("\n") ? "\n" : "\n\n"}${arrives.text}\n` }
    : { startPos: at, endPos: at, insertedText: `${arrives.text}\n\n` };
}

// This file's departures as one, read from the parse the edit pass was handed; null when nothing leaves it.
function departureIn(top: Node, file: string, plan: string, orders: FileOrders): { readonly source: SourceFile; readonly departure: Departure } | null {
  if (orders.departs.length === 0) {
    return null;
  }
  const source = readSource(top);
  const groups = groupsOf(readMovesFile(plan)).get(file);
  const departures = orders.departs.map((to) =>
    departureOf(
      source,
      (groups?.get(to) ?? []).map(({ row, name }) => ({ row, name })),
    ),
  );
  return { source, departure: joinedDepartures(departures) };
}

function edit(top: Node, file: string, plan: string, orders: FileOrders): readonly Edit[] {
  const leaving = departureIn(top, file, plan, orders);
  for (const to of orders.departs) {
    count("departed", to);
  }
  // A specifier inside a span the departure already deletes, such as an import only leaving text read, goes with it.
  const departed = leaving === null ? [] : departureEdits(leaving.source, leaving.departure).filter(({ insertedText }) => insertedText === "");
  const drops = dropped(top, file, orders.drops).filter((node) => {
    const { start, end } = node.range();
    return !departed.some(({ startPos, endPos }) => startPos <= start.index && end.index <= endPos);
  });
  // An import the departure empties may be the one a read-back name joins: the join writes the list without the
  // departing specifiers, and the departure then leaves them to it.
  const emptied = leaving === null ? { named: [], whole: [] } : departingImports(leaving.source, leaving.departure);
  const departing = [...emptied.named, ...emptied.whole.flatMap((statement) => bindingsOf(statement))];
  const joined = new Set<number>();
  const edits: Edit[] = [];
  // One import pass for arriving text and read-back names: two would each insert after the last import, at one offset.
  const lines = [...(orders.arrives?.imports ?? []), ...orders.imports];
  if (lines.length > 0) {
    edits.push(...importEdits(top, lines, [...drops, ...departing], joined));
  }
  if (leaving !== null) {
    edits.push(...departureEdits(leaving.source, leaving.departure, joined));
  }
  if (orders.arrives !== null) {
    edits.push(arrivalEdit(top, orders.arrives));
    count("arrived", file);
  }
  edits.push(...deleteMembers(drops.filter((node) => !joined.has(node.id()))));
  for (const _ of drops) {
    count("dropped", file);
  }
  if (orders.reexports.length > 0) {
    const end = top.range().end.index;
    edits.push({ startPos: end, endPos: end, insertedText: `${top.text().endsWith("\n") ? "" : "\n"}${reexportLines(orders.reexports)}\n` });
    for (const _ of orders.reexports) {
      count("re-exported", file);
    }
  }
  return folded(edits);
}

// An insertion where a deletion starts, as a new import above a departing first statement, rides in that deletion:
// commitEdits takes one edit per place.
function folded(edits: readonly Edit[]): readonly Edit[] {
  const deletionAt = new Map(
    edits.filter(({ startPos, endPos, insertedText }) => endPos > startPos && insertedText === "").map((each) => [each.startPos, each] as const),
  );
  const riding = new Map<number, string>();
  const rest: Edit[] = [];
  for (const each of edits) {
    if (each.startPos === each.endPos && each.insertedText !== "" && deletionAt.has(each.startPos)) {
      riding.set(each.startPos, `${riding.get(each.startPos) ?? ""}${each.insertedText}`);
    } else {
      rest.push(each);
    }
  }
  return rest.map((each) => {
    const inserted = deletionAt.get(each.startPos) === each ? riding.get(each.startPos) : undefined;
    return inserted === undefined ? each : { ...each, insertedText: inserted };
  });
}

// A door barrel's new re-export statements, one per module and kind, names sorted.
function reexportLines(reexports: FileOrders["reexports"]): string {
  const byModule = Map.groupBy(reexports, ({ from, typeOnly }) => `${typeOnly ? "type " : ""}${from}`);
  return [...byModule]
    .map(([key, names]) => {
      const typeOnly = key.startsWith("type ");
      const from = typeOnly ? key.slice("type ".length) : key;
      return `export ${typeOnly ? "type " : ""}{ ${names
        .map(({ name }) => name)
        .toSorted()
        .join(", ")} } from "${from}";`;
    })
    .join("\n");
}

// --- params ---------------------------------------------------------------------------------------------------------

const readOrders: PlanReader<ReadonlyMap<string, unknown>> = planEntries(planValue);
const readKeyOrders: PlanReader<ReadonlyMap<string, readonly unknown[]>> = planEntries(planList(planValue));

const isKeyOrder = (value: unknown): value is KeyOrder =>
  isRecord(value) && typeof value["row"] === "string" && typeof value["local"] === "string" && typeof value["declares"] === "boolean";

const isFileOrders = (value: unknown): value is FileOrders =>
  isRecord(value) && Array.isArray(value["departs"]) && Array.isArray(value["imports"]) && Array.isArray(value["drops"]) && Array.isArray(value["reexports"]);

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const top = root.root();
  const { params } = options;
  const plan = params["plan"] ?? DEFAULT_PLAN_FILE;
  if (params["pass"] === "scan") {
    const watched = new Set(
      parsePlan(
        params["names"] ?? "[]",
        planList((value, at) => String(planValue(value, at))),
      ),
    );
    attach(
      SCAN_KEY,
      scan(top, file, watched).map(({ kind, specifier, target, names }) => ({ file, kind, specifier, target, names: names.map((name) => ({ ...name })) })),
    );
    return Promise.resolve(null);
  }
  if (params["pass"] === "key") {
    const orders = (parsePlan(params["keys"] ?? "{}", readKeyOrders).get(file) ?? []).filter(isKeyOrder);
    attach(
      KEYED,
      orders.flatMap((order) => keyedSites(top, file, order).map(({ site, row }) => ({ site, row }))),
    );
    return Promise.resolve(null);
  }
  if (params["pass"] === "edit") {
    const orders = parsePlan(params["orders"] ?? "{}", readOrders).get(file);
    const edits = isFileOrders(orders) ? edit(top, file, plan, orders) : [];
    return Promise.resolve(edits.length === 0 ? null : top.commitEdits([...edits]));
  }
  attach(
    SURVEY_KEY,
    survey(top, file, plan).map(({ to, departure }) => ({ file, to, departure: departureData(departure) })),
  );
  return Promise.resolve(null);
});

// A departure as attached data: interfaces carry no index signature, so each field is spelled into a plain literal.
function departureData({ rows, names, exported, readBack, text, values, imports, kept, shared, header, droppedImports }: Departure): TransformData {
  return {
    rows: rows.map(({ row, refusal, detail }) => ({ row, refusal, detail })),
    names: [...names],
    exported: [...exported],
    readBack: readBack.map(({ name, typeOnly, readers }) => ({ name, typeOnly, readers: [...readers] })),
    text,
    values: [...values],
    imports: imports.map(({ specifier, imported, local, typeOnly }) => ({ specifier, imported, local, typeOnly })),
    kept: kept.map((helper) => ({ name: helper.name, typeOnly: helper.typeOnly, exported: helper.exported })),
    shared: [...shared],
    header,
    droppedImports: [...droppedImports],
  };
}

export default codemod;
