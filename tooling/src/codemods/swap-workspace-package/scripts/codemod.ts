// Folds a rebuilt workspace package into the name of the package it replaces, before the driver deletes the retired
// trees and renames the adopted ones (`tooling/src/package-swap/index.ts`). Every spelling of the adopted name becomes
// the retired one; a row the rename makes equal to a sibling replaces that sibling; a gate row naming a retired file
// the adopted tree lacks is deleted; every other gate row naming the retired package is decided by the plan.
//
// The census is the proof, and it refuses instead of guessing: a gate site that names the retired package and no rule
// or plan row decides, an adopted-tree import that reaches the retired trees, an outside reach or comment cite whose
// adopted counterpart does not exist, and a plan row that matches no node or more than one each fail the file.
//
// Outside the adopted trees, an import specifier of the retired package is never rewritten: before the swap it names
// the retired package and after it the adopted one, so the application's specifiers stay byte-identical.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TS from "codemod:ast-grep/langs/tsx";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

// The plan lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_PLAN_FILE = "codemod-package-swap.json";

/** A gate row the plan decides: the node whose whole text is `anchor`, then `depth` row levels up from it. */
interface PlannedRow {
  readonly file: string;
  /** The exact text of one string's content, one template fragment or one identifier. */
  readonly anchor: string;
  /** 1 deletes or keeps the nearest row holding the anchor; 2 the row holding that one. */
  readonly depth: number;
  readonly verdict: "retire" | "keep";
  readonly reason: string;
}

interface Plan {
  /** The package name that survives, as its directory under `packages/` and `tests/`. */
  readonly retire: string;
  /** The rebuilt package, renamed to `retire`. */
  readonly adopt: string;
  /** Files under the gate rules: collisions, absent-file rows and the planned rows. */
  readonly gates: readonly string[];
  readonly rows: readonly PlannedRow[];
  /** Files the driver deletes; the transform leaves them alone. */
  readonly deleteFiles: readonly string[];
  /** A comment cite of a retired file the adopted tree moved, to its new home. */
  readonly cites: Readonly<Record<string, string>>;
}

// The node kinds whose text can spell a package name.
const TEXT: RuleConfig<TS> = {
  rule: {
    any: [
      { kind: "string_fragment" },
      { kind: "comment" },
      { kind: "identifier" },
      { kind: "property_identifier" },
      { kind: "shorthand_property_identifier" },
      { kind: "type_identifier" },
      { kind: "regex_pattern" },
    ],
  },
};

/** Every text node that can spell a name; the plan decides which ones change. */
export const getSelector: GetSelector<TS> = () => TEXT;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringsOf(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`plan: ${field} must be a list of strings`);
  }
  return value as readonly string[];
}

function rowOf(value: unknown, index: number): PlannedRow {
  const fields = isRecord(value) ? value : {};
  const { file, anchor, depth, verdict, reason } = fields;
  if (
    typeof file !== "string" ||
    typeof anchor !== "string" ||
    typeof depth !== "number" ||
    (verdict !== "retire" && verdict !== "keep") ||
    typeof reason !== "string" ||
    reason === ""
  ) {
    throw new Error(`plan: rows[${index}] needs file, anchor, depth, verdict (retire or keep) and a reason`);
  }
  return { file, anchor, depth, verdict, reason };
}

function readPlan(targetDir: string, planFile: string): Plan {
  const parsed: unknown = JSON.parse(readFileSync(join(targetDir, planFile), "utf8"));
  if (!isRecord(parsed) || typeof parsed["retire"] !== "string" || typeof parsed["adopt"] !== "string") {
    throw new Error(`${planFile}: expected { retire, adopt, gates, rows, deleteFiles, cites }`);
  }
  const cites = parsed["cites"] ?? {};
  if (!isRecord(cites) || Object.values(cites).some((to) => typeof to !== "string")) {
    throw new Error(`${planFile}: cites maps a retired path to a string`);
  }
  const rows = parsed["rows"] ?? [];
  if (!Array.isArray(rows)) {
    throw new Error(`${planFile}: rows must be a list`);
  }
  return {
    retire: parsed["retire"],
    adopt: parsed["adopt"],
    gates: stringsOf(parsed["gates"] ?? [], "gates"),
    rows: rows.map(rowOf),
    deleteFiles: stringsOf(parsed["deleteFiles"] ?? [], "deleteFiles"),
    cites: cites as Readonly<Record<string, string>>,
  };
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);
}

function constantOf(kebab: string): string {
  return kebab.toUpperCase().replaceAll("-", "_");
}

function camelOf(kebab: string): string {
  return kebab.replaceAll(/-(\w)/gu, (_, letter: string) => letter.toUpperCase());
}

function pascalOf(kebab: string): string {
  const camel = camelOf(kebab);
  return `${camel.charAt(0).toUpperCase()}${camel.slice(1)}`;
}

/** The four spellings of the adopted name, each with the retired spelling that replaces it. */
interface Names {
  readonly retire: string;
  readonly adopt: string;
  readonly renames: readonly (readonly [RegExp, string])[];
  readonly retiredText: readonly RegExp[];
  readonly retiredIdentifier: readonly RegExp[];
}

function namesOf(plan: Plan): Names {
  const { retire, adopt } = plan;
  return {
    retire,
    adopt,
    renames: [
      [new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(adopt)}(?![A-Za-z0-9_])`, "gu"), retire],
      [new RegExp(`(?<![A-Za-z0-9])${constantOf(adopt)}(?![A-Za-z0-9])`, "gu"), constantOf(retire)],
      [new RegExp(`(?<![A-Za-z0-9])${camelOf(adopt)}(?![a-z0-9])`, "gu"), camelOf(retire)],
      [new RegExp(`${pascalOf(adopt)}(?![a-z0-9])`, "gu"), pascalOf(retire)],
    ],
    // A string that names the retired package: a tree path, an alias, a population token, an alternation member, a
    // whole-string package key or a name that leads with it. A contracts subdirectory such as `src/inference/` is not one.
    retiredText: [
      new RegExp(String.raw`(?<![\w-])(?:packages|tests)/${escapeRegExp(retire)}(?![\w-])`, "u"),
      new RegExp(`#${escapeRegExp(retire)}/`, "u"),
      new RegExp(String.raw`(?<![\w/])@${escapeRegExp(retire)}(?![\w-])`, "u"),
      new RegExp(String.raw`@orb/${escapeRegExp(retire)}(?![\w-])`, "u"),
      new RegExp(`[(|]${escapeRegExp(retire)}[|)]`, "u"),
      new RegExp(`^${escapeRegExp(retire)}(?:-|$)`, "u"),
    ],
    retiredIdentifier: [new RegExp(`^${constantOf(retire)}(?:_|$)`, "u"), new RegExp(`^${camelOf(retire)}(?:[A-Z]|$)`, "u")],
  };
}

function renamed(text: string, names: Names): string {
  return names.renames.reduce((current, [pattern, to]) => current.replaceAll(pattern, to), text);
}

function namesRetired(node: SgNode<TS>, names: Names): boolean {
  const text = node.text();
  // A text that spells the adopted name is the adopted row's, whatever else it holds.
  if (node.kind() === "comment" || renamed(text, names) !== text) {
    return false;
  }
  if (node.kind() === "string_fragment" || node.kind() === "regex_pattern") {
    return names.retiredText.some((pattern) => pattern.test(text));
  }
  return names.retiredIdentifier.some((pattern) => pattern.test(text));
}

// Containers whose children are rows: a list, an argument list, an object, a module or function body.
const ROW_CONTAINER_KINDS = ["array", "arguments", "object", "program", "statement_block"] as const;
const ROW_CONTAINERS: ReadonlySet<string> = new Set(ROW_CONTAINER_KINDS);
const ROW_CONTAINER: RuleConfig<TS> = { rule: { any: ROW_CONTAINER_KINDS.map((kind) => ({ kind })) } };
// A plan anchor that is no single text node is a whole statement's text.
const STATEMENT: RuleConfig<TS> = { rule: { any: [{ kind: "lexical_declaration" }, { kind: "expression_statement" }] } };
const SEPARATORS: ReadonlySet<string> = new Set([",", "[", "]", "(", ")", "{", "}"]);

function isRow(node: SgNode<TS>): boolean {
  const parent = node.parent();
  return parent !== null && ROW_CONTAINERS.has(parent.kind()) && node.isNamed() && node.kind() !== "comment";
}

function rowAbove(node: SgNode<TS>): SgNode<TS> | null {
  let current: SgNode<TS> | null = node.parent();
  while (current !== null && !isRow(current)) {
    current = current.parent();
  }
  return current;
}

function rowAt(node: SgNode<TS>, depth: number): SgNode<TS> | null {
  let row: SgNode<TS> | null = isRow(node) ? node : rowAbove(node);
  for (let level = 1; level < depth && row !== null; level += 1) {
    row = rowAbove(row);
  }
  return row;
}

/** What makes two rows of one container the same row: the identity the rename can make two siblings share. */
function identityOf(row: SgNode<TS>, rename: (text: string) => string): string {
  const flat = (node: SgNode<TS>): string => rename(node.text()).replaceAll(/\s+/gu, " ");
  const kind = row.kind();
  if (kind === "pair") {
    const key = row.field("key");
    return `key:${key === null ? "" : rename(key.text()).replaceAll(/^["']|["']$/gu, "")}`;
  }
  if (kind === "object") {
    // A rule or target row is named by its first property: `name`, `file`, `path`.
    const first = row.children().find((child) => child.kind() === "pair");
    return first === undefined ? `object:${flat(row)}` : `object:${flat(first)}`;
  }
  if (kind === "lexical_declaration" || kind === "export_statement") {
    const name = row.find({ rule: { kind: "variable_declarator" } })?.field("name");
    return name === null || name === undefined ? `statement:${flat(row)}` : `binding:${rename(name.text())}`;
  }
  return `${kind}:${flat(row)}`;
}

interface Range {
  readonly start: number;
  readonly end: number;
}

function lineStartIndex(node: SgNode<TS>): number {
  const { index, column } = node.range().start;
  return index - column;
}

// The comments directly above a row, each on its own line, belong to it.
function leadingStart(row: SgNode<TS>): number {
  let start = row.range().start.index;
  let line = row.range().start.line;
  let previous = row.prev();
  while (previous !== null && previous.kind() === "comment" && previous.range().end.line === line - 1) {
    const before = previous.prev();
    if (before !== null && before.range().end.line === previous.range().start.line) {
      break;
    }
    start = previous.range().start.index;
    line = previous.range().start.line;
    previous = previous.prev();
  }
  return start;
}

function namedSibling(node: SgNode<TS> | null, step: (current: SgNode<TS>) => SgNode<TS> | null): SgNode<TS> | null {
  let current = node === null ? null : step(node);
  while (current !== null && (current.kind() === "comment" || SEPARATORS.has(current.kind()))) {
    current = step(current);
  }
  return current;
}

function deletionOf(row: SgNode<TS>, bytes: Uint8Array): Range {
  const start = leadingStart(row);
  if (row.parent()?.kind() === "program") {
    const newline = 10;
    let end = row.range().end.index;
    while (end < bytes.length && bytes[end] !== newline) {
      end += 1;
    }
    const lineStart = start - (row.range().start.index - lineStartIndex(row));
    return { start: Math.min(start, lineStart), end: Math.min(end + 1, bytes.length) };
  }
  const following = row.next();
  const comma = following !== null && following.kind() === "," ? following : null;
  const next = namedSibling(comma ?? row, (node) => node.next());
  if (next !== null) {
    // Up to the next row's own leading comments, so they stay with it.
    return { start, end: leadingStart(next) };
  }
  const previous = namedSibling(row, (node) => node.prev());
  if (previous === null) {
    return { start, end: (comma ?? row).range().end.index };
  }
  const previousComma = previous.next();
  return comma !== null && previousComma !== null && previousComma.kind() === ","
    ? { start: previousComma.range().end.index, end: comma.range().end.index }
    : { start: previous.range().end.index, end: row.range().end.index };
}

function contains(range: Range, node: SgNode<TS>): boolean {
  const { start, end } = node.range();
  return start.index >= range.start && end.index <= range.end;
}

function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

// POSIX normalize over target-relative paths; a climb above the target root keeps its `..` segments.
function normalize(path: string): string {
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === ".." && parts.length > 0 && parts.at(-1) !== "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

function exists(targetDir: string, path: string): boolean {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  try {
    return readdirSync(join(targetDir, dirOf(trimmed) === "" ? "." : dirOf(trimmed))).includes(trimmed.slice(trimmed.lastIndexOf("/") + 1));
  } catch {
    // A parent directory that does not exist holds nothing.
    return false;
  }
}

interface Trees {
  readonly retired: readonly string[];
  readonly adopted: readonly string[];
}

function treesOf(names: Names): Trees {
  return {
    retired: [`packages/${names.retire}/`, `tests/${names.retire}/`],
    adopted: [`packages/${names.adopt}/`, `tests/${names.adopt}/`],
  };
}

/** The adopted path that takes a retired path's place, or null when the path is in neither retired tree. */
function counterpartOf(path: string, names: Names): string | null {
  for (const root of ["packages", "tests"]) {
    const retired = `${root}/${names.retire}/`;
    if (path.startsWith(retired)) {
      return `${root}/${names.adopt}/${path.slice(retired.length)}`;
    }
  }
  return null;
}

const MODULE_SPECIFIER: RuleConfig<TS> = {
  rule: {
    kind: "string",
    any: [
      { inside: { kind: "import_statement" } },
      { inside: { kind: "export_statement" } },
      { inside: { kind: "arguments", inside: { kind: "call_expression", has: { field: "function", kind: "import" } } } },
      {
        inside: {
          kind: "arguments",
          inside: {
            kind: "call_expression",
            has: {
              field: "function",
              kind: "member_expression",
              all: [
                { has: { field: "object", kind: "identifier", regex: "^vi$" } },
                { has: { field: "property", kind: "property_identifier", regex: "^(?:mock|doMock|unmock|doUnmock|importActual|importMock)$" } },
              ],
            },
          },
        },
      },
    ],
  },
};

/** Where one specifier lands, as a target-relative path, or null for a bare package name. */
function landingOf(specifier: string, importer: string, names: Names): string | null {
  if (specifier.startsWith(".")) {
    return normalize(`${dirOf(importer)}/${specifier}`);
  }
  for (const [alias, tree] of [
    [`#${names.retire}/`, `packages/${names.retire}/src/`],
    [`#${names.adopt}/`, `packages/${names.adopt}/src/`],
  ] as const) {
    if (specifier.startsWith(alias)) {
      return `${tree}${specifier.slice(alias.length)}`;
    }
  }
  return null;
}

function exportsOf(targetDir: string, names: Names): ReadonlySet<string> {
  const manifest: unknown = JSON.parse(readFileSync(join(targetDir, "packages", names.adopt, "package.json"), "utf8"));
  const exported = isRecord(manifest) ? manifest["exports"] : undefined;
  return new Set(isRecord(exported) ? Object.keys(exported) : []);
}

/** What one file's fold reads: the plan, its names, the target and the file's own bytes. */
interface FileContext {
  readonly plan: Plan;
  readonly names: Names;
  readonly targetDir: string;
  readonly file: string;
  readonly bytes: Uint8Array;
}

/** The refusal for one module specifier, or null when the swap keeps it whole. */
function specifierRefusal(specifier: string, line: number, context: FileContext): string | null {
  const { names, file, targetDir } = context;
  const trees = treesOf(names);
  const inAdopted = trees.adopted.some((tree) => file.startsWith(tree));
  const packageName = `@orb/${names.retire}`;
  if (specifier === packageName || specifier.startsWith(`${packageName}/`)) {
    const subpath = specifier === packageName ? "." : `.${specifier.slice(packageName.length)}`;
    if (inAdopted) {
      return `${line}: the adopted tree imports the retired package (${specifier})`;
    }
    return exportsOf(targetDir, names).has(subpath) ? null : `${line}: ${specifier} has no adopted export ${subpath}`;
  }
  const landing = landingOf(specifier, file, names);
  if (landing === null || !trees.retired.some((tree) => landing.startsWith(tree))) {
    return null;
  }
  if (inAdopted) {
    return `${line}: the adopted tree reaches the retired tree (${specifier})`;
  }
  const counterpart = counterpartOf(landing, names);
  return counterpart !== null && exists(targetDir, counterpart) ? null : `${line}: ${specifier} has no adopted counterpart ${counterpart ?? landing}`;
}

// A rooted cite of a retired path in comment text, bounded as `tooling/src/eslint/cites.ts` bounds a path.
function retiredCite(names: Names): RegExp {
  return new RegExp(String.raw`(?<![\w@./*"'-])(?:packages|tests)/${escapeRegExp(names.retire)}/[\w@./-]*[\w@/-]`, "gu");
}

/** A comment with every retired cite checked: kept when its adopted counterpart exists, moved by the plan, else refused. */
function recite(node: SgNode<TS>, context: FileContext, refusals: string[]): string {
  return node.text().replaceAll(retiredCite(context.names), (cite) => {
    const moved = context.plan.cites[cite];
    if (moved !== undefined) {
      return moved;
    }
    const counterpart = counterpartOf(cite, context.names);
    if (counterpart === null || !exists(context.targetDir, counterpart)) {
      refusals.push(`${node.range().start.line + 1}: cite ${cite} has no adopted counterpart and no plan cite`);
    }
    return cite;
  });
}

/** The rows whose identity the rename makes equal to an adopted sibling's: each is the retired twin. */
function collidingRows(rootNode: SgNode<TS>, names: Names): readonly SgNode<TS>[] {
  const rename = (text: string): string => renamed(text, names);
  const unchanged = (text: string): string => text;
  return rootNode.findAll(ROW_CONTAINER).flatMap((container) => {
    const groups = new Map<string, { retired: SgNode<TS>[]; adopted: number }>();
    for (const child of container.children().filter(isRow)) {
      const key = identityOf(child, rename);
      const group = groups.get(key) ?? { retired: [], adopted: 0 };
      if (identityOf(child, unchanged) === key) {
        group.retired.push(child);
      } else {
        group.adopted += 1;
      }
      groups.set(key, group);
    }
    return [...groups.values()].flatMap(({ retired, adopted }) => (adopted > 0 ? retired : []));
  });
}

// A string read as a file path: a regular-expression anchor and escaped dots are the dependency-cruiser spelling.
function pathOfPattern(text: string): string {
  return text.replace(/^\^/u, "").replace(/\$$/u, "").replaceAll("\\\\.", ".").replaceAll("\\.", ".");
}

/** Rows that are a retired file path the adopted tree lacks: a list member, or a map entry keyed by the path. */
function absentFileRows(rootNode: SgNode<TS>, context: FileContext): readonly SgNode<TS>[] {
  return rootNode.findAll({ rule: { kind: "string_fragment" } }).flatMap((fragment) => {
    const path = pathOfPattern(fragment.text());
    const counterpart = /^[\w@./-]+\.[a-z]+$/u.test(path) ? counterpartOf(path, context.names) : null;
    const literal = fragment.parent();
    if (counterpart === null || literal === null || exists(context.targetDir, counterpart)) {
      return [];
    }
    if (isRow(literal)) {
      return [literal];
    }
    const pair = literal.parent();
    return pair !== null && pair.kind() === "pair" && pair.field("key")?.id() === literal.id() ? [pair] : [];
  });
}

/** The rows the plan names: retired ones to delete, kept ones whose retired names the census accepts. */
function plannedRows(rootNode: SgNode<TS>, context: FileContext): { readonly retired: readonly SgNode<TS>[]; readonly kept: readonly Range[] } {
  const retired: SgNode<TS>[] = [];
  const kept: Range[] = [];
  for (const planned of context.plan.rows.filter((row) => row.file === context.file)) {
    const texts = rootNode.findAll(TEXT).filter((node) => node.kind() !== "comment" && node.text() === planned.anchor);
    const anchors = texts.length > 0 ? texts : rootNode.findAll(STATEMENT).filter((node) => node.text() === planned.anchor);
    const [anchor] = anchors;
    if (anchors.length !== 1 || anchor === undefined) {
      throw new Error(`${context.file}: plan row anchor ${JSON.stringify(planned.anchor)} matches ${anchors.length} nodes, not 1`);
    }
    const row = rowAt(anchor, planned.depth);
    if (row === null) {
      throw new Error(`${context.file}: plan row anchor ${JSON.stringify(planned.anchor)} has no row at depth ${planned.depth}`);
    }
    if (planned.verdict === "retire") {
      retired.push(row);
    } else {
      kept.push({ start: row.range().start.index, end: row.range().end.index });
    }
  }
  return { retired, kept };
}

interface GateFold {
  readonly deletions: readonly Range[];
  readonly kept: readonly Range[];
}

function foldGate(rootNode: SgNode<TS>, context: FileContext): GateFold {
  const planned = plannedRows(rootNode, context);
  const rows = new Map<number, SgNode<TS>>();
  for (const row of [...collidingRows(rootNode, context.names), ...absentFileRows(rootNode, context), ...planned.retired]) {
    rows.set(row.id(), row);
  }
  // A row inside another deleted row goes with it.
  const ranges = [...rows.values()].map((row) => deletionOf(row, context.bytes)).toSorted((left, right) => left.start - right.start || right.end - left.end);
  const deletions = ranges.filter((range, index) => !ranges.slice(0, index).some((outer) => outer.start <= range.start && range.end <= outer.end));
  return { deletions, kept: planned.kept };
}

/** The rename of one text node, with the census's refusals for it. */
function textEdit(node: SgNode<TS>, context: FileContext, gate: GateFold | null, refusals: string[]): Edit | null {
  if (gate !== null && namesRetired(node, context.names) && !gate.kept.some((range) => contains(range, node))) {
    refusals.push(`${node.range().start.line + 1}: ${JSON.stringify(node.text())} names the retired package and no rule or plan row decides it`);
  }
  const cited = node.kind() === "comment" ? recite(node, context, refusals) : node.text();
  const next = renamed(cited, context.names);
  return next === node.text() ? null : node.replace(next);
}

const codemod: Codemod<TS> = (root, options) => {
  const plan = readPlan(options.targetDir, options.params["plan"] ?? DEFAULT_PLAN_FILE);
  const names = namesOf(plan);
  const file = root.relativeFilename();
  if (treesOf(names).retired.some((tree) => file.startsWith(tree)) || plan.deleteFiles.includes(file)) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const context: FileContext = { plan, names, targetDir: options.targetDir, file, bytes: new TextEncoder().encode(rootNode.text()) };
  const refusals = rootNode.findAll(MODULE_SPECIFIER).flatMap((node) => specifierRefusal(node.text().slice(1, -1), node.range().start.line + 1, context) ?? []);
  const gate = plan.gates.includes(file) ? foldGate(rootNode, context) : null;
  const deletions = gate?.deletions ?? [];
  const out: Edit[] = deletions.map((range) => ({ startPos: range.start, endPos: range.end, insertedText: "" }));
  for (const node of rootNode.findAll(TEXT)) {
    const edit = deletions.some((range) => contains(range, node)) ? null : textEdit(node, context, gate, refusals);
    if (edit !== null) {
      out.push(edit);
    }
  }
  if (refusals.length > 0) {
    // One line: the runtime prints only an error's first line.
    throw new Error(`${file}: the swap cannot decide ${refusals.length} site(s): ${refusals.join(" | ")}`);
  }
  return Promise.resolve(out.length === 0 ? null : rootNode.commitEdits(out));
};

export default codemod;
