// `pnpm unwired graph-sites`: every site of a symbol, from the checker's find-references, or of a type, from the
// checker's type at each name, call and string literal; written as the site plan a codemod reads.
//
// - A site key is `<path>#<enclosing names>#<ordinal>`. The enclosing names follow the codemod side's rule
//   (`scopeNames` in `tooling/src/codemods/thread-parameter/scripts/codemod.ts`): a function, generator, method or class
//   declaration names itself, and a variable declarator or object literal member whose value is a function expression or
//   an arrow takes its own name. A declaration with no body, an abstract class, a class field and a generator
//   expression name nothing, since the tree-sitter grammar gives them other node kinds. `module` stands for no name.
// - The ordinal counts the sites of the same reference kind (REFERENCE_KINDS) in that enclosing path, in source order:
//   calls among calls, imports among imports. Both sides compute a kind from syntax alone; the codemod side cannot list
//   every checker reference (a re-export, a type position, a doc comment), so a count over all of them could never match.
// - A key never carries a line: an edit above a site leaves its key alone. Line and column are for display.
// - A declaration, import or export site also carries its row key under docs/law/unwired-fields-scan.md "Row keys and
//   the review ledger": `file:Home.member` or `file:name`, which names no line, offset or ordinal either.
// - The syntax context is the census's own (./census.ts `contextOf`), so a plan row and a census shape use one
//   vocabulary.

import type { Node, NoSubstitutionTemplateLiteral, SourceFile, StringLiteral } from "@typescript/native/ast";
import {
  isArrayBindingPattern,
  isArrowFunction,
  isAsExpression,
  isCallExpression,
  isClassDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportClause,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isJSDoc,
  isJsxClosingElement,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isMethodDeclaration,
  isNamespaceImport,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadElement,
  isStatement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTypeNode,
  isVariableDeclaration,
  ModifierFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, NodeHandle, ReferencedSymbolEntry, Type } from "@typescript/native/sync";
import { SymbolFlags } from "@typescript/native/sync";
import { editorColumnOf, editorLineOf } from "../../floor/typescript/editor-lines.ts";
import type { WalkScope } from "../files-scope.ts";
import { inScope } from "../files-scope.ts";
import type { NativeWorld } from "../native.ts";
import { aliasTarget, constituents, DEFAULT_LIBRARY, declarationKeys, eachDescendant, hasFlag, sameNode } from "../native.ts";
import { programsApart } from "../worlds.ts";
import { contextOf, contextShape, contextSignature, Slots } from "./census.ts";

/**
 * What a site does, read from its syntax alone, first match wins. `literal`: a string literal. `doc`: inside a doc
 * comment. `import`: an import specifier, clause or `import =`. `export`: an export specifier, `export =` or
 * `export default`. `declaration`: the name a declaration declares. `jsx`: a JSX tag name. `type`: inside a type node,
 * `typeof x` and a heritage clause entry included. `call`: the callee of a call or a tagged template, through one
 * property access. `new`: the class a `new` builds. `value`: every other read or write.
 */
export const REFERENCE_KINDS = ["literal", "doc", "import", "export", "declaration", "jsx", "type", "call", "new", "value"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/**
 * How a site hides from a syntax census of the target's name. `alias`: found through another symbol's group, or a
 * renaming import or export. `destructure`: inside a binding pattern. `computed-key`: inside a computed property name,
 * or the key of an element access. `hand-off`: passed whole, through parentheses and assertions, as an argument.
 */
export const HIDING_TAGS = ["alias", "destructure", "computed-key", "hand-off"] as const;
export type HidingTag = (typeof HIDING_TAGS)[number];

/** Why a reference find-references answered is not a planned site: outside the `--files` scope, in a file the merged
 *  program does not own (a library, or a world apart), or a handle the program's tree does not resolve. */
export const UNPLACED_REASONS = ["outside-scope", "outside-program", "unresolved-node"] as const;
export type UnplacedReason = (typeof UNPLACED_REASONS)[number];

/** A codemod's touched keys against the plan: `confirmed` a planned site, `refuted` no site of any target, and
 *  `unresolved` a planned site the list does not name. */
export const CHECK_VERDICTS = ["confirmed", "refuted", "unresolved"] as const;
export type CheckVerdict = (typeof CHECK_VERDICTS)[number];

/** How a type site holds the target: its type is the target, or a union with every arm of the target. */
const TYPE_MATCHES = ["exact", "within"] as const;
type TypeMatch = (typeof TYPE_MATCHES)[number];

/** Where a symbol is declared: the tree's own files, the compiler's default library ({@link DEFAULT_LIBRARY}), a
 *  library package by its name, or `outside` for a file of the tree no merged world owns. */
const OURS = "ours";
const OUTSIDE = "outside";

/** One site of a plan. */
export interface PlannedSite {
  readonly key: string;
  readonly path: string;
  /** From 1, for display only. */
  readonly line: number;
  /** From 1, in UTF-16 code units, for display only. */
  readonly column: number;
  readonly kind: ReferenceKind;
  /** The census's shape: the site's kind and its nearest ancestors with the slot each sits under. */
  readonly context: string;
  /** The whole census signature, to the site's statement. */
  readonly signature: string;
  readonly hides: readonly HidingTag[];
  /** The row key of the declaration, import or export the site names; absent at a use. */
  readonly rowKey?: string;
  /** The `--in-scope` names the checker resolves to a value at the site. */
  readonly inScope?: readonly string[];
  /** Symbol mode: `own` for the asked symbol's group, else the name of the symbol whose group found it (an alias). */
  readonly group?: string;
  /** Symbol mode: where the group's symbol is declared. */
  readonly declaredIn?: string;
  /** Type mode: how the site's type holds the target. */
  readonly match?: TypeMatch;
}

/** One context shape among a target's sites, the row a codemod's fixture matrix takes a case from. */
export interface CensusRow {
  readonly context: string;
  readonly sites: number;
  readonly kinds: Readonly<Partial<Record<ReferenceKind, number>>>;
  readonly hides: Readonly<Partial<Record<HidingTag, number>>>;
  /** The first sites, `path:line`. */
  readonly samples: readonly string[];
}

/** One target and its sites. */
export interface TargetPlan {
  readonly asked: string;
  readonly mode: "symbol" | "type";
  /** The declaration the target resolved to, `path:line`. */
  readonly declared: string;
  /** The target declaration's row key. */
  readonly rowKey: string;
  /** The program files in scope: find-references searched them, or the type pass walked them. */
  readonly scanned: number;
  readonly sites: readonly PlannedSite[];
  /** The sites by reference kind. */
  readonly kinds: Readonly<Partial<Record<ReferenceKind, number>>>;
  /** Every context shape, most sites first. */
  readonly census: readonly CensusRow[];
  /** Symbol mode: the references find-references answered that are not sites, by reason. */
  readonly unplaced: Readonly<Record<UnplacedReason, number>>;
}

/** The site plans of a run, with the key rule and the vocabularies a reader needs. */
export interface SitesReport {
  readonly keyRule: string;
  readonly kinds: readonly ReferenceKind[];
  readonly scope: WalkScope;
  readonly targets: readonly TargetPlan[];
  /** The worlds the merged program leaves out, whose files hold no site. */
  readonly worldsApart: readonly string[];
  /** Each `--check` key with its verdict; null without `--check`. */
  readonly check: Readonly<Record<CheckVerdict, readonly string[]>> | null;
  readonly limits: readonly string[];
}

const KEY_RULE =
  "<path from the repository root>#<enclosing names, outermost first, joined by '.', or 'module'>#<0-based ordinal among sites of the same kind in that enclosing path, in source order>";

const SITE_LIMITS: readonly string[] = [
  "Symbol mode sees what find-references links to the declaration: a string key under a keyof constraint, a computed key and a name read from data are no reference.",
  "Type mode asks the type of every identifier, call and string literal in scope: a value held only inside an expression that is neither (a parenthesized or asserted value, an element access) shows only at its names.",
  "Type mode matches a type by identity: a structurally equal type the checker builds apart, or a narrowed arm of the target, is not a site.",
  "The merged program reads no world apart (worldsApart) and no file outside every world: their sites are not planned.",
  "A row key covers a declaration, import or export site; a union option on the path carries no tag, and a procedure or route is keyed by its file and name, never by its path.",
];

const MODULE_SCOPE = "module";
const KEY_JOIN = "#";
const NAME_JOIN = ".";
const TARGET_JOIN = "#";
const ROW_JOIN = ":";
const OWN_GROUP = "own";
const SHOWN_SAMPLES = 3;

// The tree-sitter grammar spells a constructor as a method named `constructor`.
const CONSTRUCTOR_NAME = "constructor";

// A function, method, accessor or constructor names itself only with a body: without one the grammar reads a signature.
function bodiedName(node: Node): string | undefined {
  if (isFunctionDeclaration(node) || isMethodDeclaration(node)) {
    return node.body === undefined ? undefined : node.name?.getText();
  }
  if (isGetAccessorDeclaration(node) || isSetAccessorDeclaration(node)) {
    return node.body === undefined ? undefined : node.name.getText();
  }
  return isConstructorDeclaration(node) && node.body !== undefined ? CONSTRUCTOR_NAME : undefined;
}

// A declarator or object literal member names itself when its value is an arrow or a plain function expression.
function holderName(node: Node): string | undefined {
  if (!(isVariableDeclaration(node) || isPropertyAssignment(node))) {
    return undefined;
  }
  const value = node.initializer;
  const named = value !== undefined && (isArrowFunction(value) || (isFunctionExpression(value) && value.asteriskToken === undefined));
  return named ? node.name.getText() : undefined;
}

// The name a node gives the scope it opens, by the codemod side's rule; undefined for a node that names nothing.
function declaredName(node: Node): string | undefined {
  if (isClassDeclaration(node)) {
    return hasFlag(node.modifierFlags, ModifierFlags.Abstract) ? undefined : node.name?.getText();
  }
  return bodiedName(node) ?? holderName(node);
}

/** The enclosing names of a node, outermost first, joined by dots; `module` at the top level. */
export function enclosingNames(node: Node): string {
  const names: string[] = [];
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    const declared = declaredName(at);
    if (declared !== undefined) {
      names.push(declared);
    }
  }
  return names.length === 0 ? MODULE_SCOPE : names.toReversed().join(NAME_JOIN);
}

const DECLARING = new Set<SyntaxKind>([
  SyntaxKind.VariableDeclaration,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ClassExpression,
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.EnumDeclaration,
  SyntaxKind.EnumMember,
  SyntaxKind.ModuleDeclaration,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.PropertySignature,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.GetAccessor,
  SyntaxKind.SetAccessor,
  SyntaxKind.Parameter,
  SyntaxKind.BindingElement,
  SyntaxKind.TypeParameter,
]);

const nameOf = (node: Node): Node | undefined => (node as { readonly name?: Node }).name;

const isDeclaredName = (node: Node): boolean => DECLARING.has(node.parent.kind) && sameNode(nameOf(node.parent), node);

// A property access's name stands for the whole access: `ns.f` is the callee, the argument, the thing assigned.
const accessOf = (node: Node): Node => (isPropertyAccessExpression(node.parent) && sameNode(node.parent.name, node) ? node.parent : node);

// The callee a call or tagged template invokes, through one property access: `f()`, `ns.f()`, `` f`…` ``.
function isCallee(node: Node): boolean {
  const target = accessOf(node);
  const { parent } = target;
  return (isCallExpression(parent) && sameNode(parent.expression, target)) || (isTaggedTemplateExpression(parent) && sameNode(parent.tag, target));
}

function isConstructed(node: Node): boolean {
  const target = accessOf(node);
  return isNewExpression(target.parent) && sameNode(target.parent.expression, target);
}

const isJsxTag = (node: Node): boolean =>
  (isJsxOpeningElement(node.parent) || isJsxSelfClosingElement(node.parent) || isJsxClosingElement(node.parent)) && sameNode(node.parent.tagName, node);

// Whether a node or an ancestor up to its statement matches `test`.
function within(node: Node, test: (at: Node) => boolean): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    if (test(at)) {
      return true;
    }
    if (isStatement(at)) {
      return false;
    }
  }
  return false;
}

/** What a site does, by {@link REFERENCE_KINDS}. */
export function referenceKind(node: Node): ReferenceKind {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return "literal";
  }
  if (within(node, isJSDoc)) {
    return "doc";
  }
  const { parent } = node;
  if (isImportSpecifier(parent) || isImportClause(parent) || isNamespaceImport(parent) || isImportEqualsDeclaration(parent)) {
    return "import";
  }
  if (isExportSpecifier(parent) || isExportAssignment(parent)) {
    return "export";
  }
  if (isDeclaredName(node)) {
    return "declaration";
  }
  if (isJsxTag(node)) {
    return "jsx";
  }
  if (within(node, isTypeNode)) {
    return "type";
  }
  if (isCallee(node)) {
    return "call";
  }
  return isConstructed(node) ? "new" : "value";
}

const isWrapper = (node: Node): boolean => isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node);

// Passed whole as an argument, or spread into one, through parentheses and assertions.
function isHandedOff(node: Node): boolean {
  let value = accessOf(node);
  while (isWrapper(value.parent)) {
    value = value.parent;
  }
  if (isSpreadElement(value.parent)) {
    value = value.parent;
  }
  const { parent } = value;
  return (isCallExpression(parent) || isNewExpression(parent)) && (parent.arguments ?? []).some((argument) => sameNode(argument, value));
}

const isRenamingSpecifier = (node: Node): boolean =>
  (isImportSpecifier(node.parent) || isExportSpecifier(node.parent)) && node.parent.propertyName !== undefined;

const isComputedKey = (node: Node): boolean =>
  within(node, isComputedPropertyName) || (isElementAccessExpression(node.parent) && sameNode(node.parent.argumentExpression, node));

/** How a site hides from a syntax census, by {@link HIDING_TAGS}. */
export function hidingTags(node: Node, group: string | undefined): readonly HidingTag[] {
  const tests: Readonly<Record<HidingTag, () => boolean>> = {
    alias: () => (group !== undefined && group !== OWN_GROUP) || isRenamingSpecifier(node),
    destructure: () => within(node, (at) => isObjectBindingPattern(at) || isArrayBindingPattern(at)),
    "computed-key": () => isComputedKey(node),
    "hand-off": () => isHandedOff(node),
  };
  return HIDING_TAGS.filter((tag) => tests[tag]());
}

// The names of a node's named declaration ancestors and its own, joined by dots: how a target spells a declaration,
// and the `Home.member` part of a row key.
function declarationPath(node: Node): string {
  const names: string[] = [];
  for (let at = node; !isSourceFile(at); at = at.parent) {
    const name = DECLARING.has(at.kind) ? nameOf(at) : undefined;
    if (name !== undefined) {
      names.push(isIdentifier(name) ? name.text : name.getText());
    }
  }
  return names.toReversed().join(NAME_JOIN);
}

// The row key a site names: its declaration's `file:Home.member`, or an import or export specifier's `file:name`.
function rowKeyOf(node: Node, kind: ReferenceKind, file: string): string | undefined {
  if (kind === "declaration") {
    return `${file}${ROW_JOIN}${declarationPath(node.parent)}`;
  }
  return kind === "import" || kind === "export" ? `${file}${ROW_JOIN}${node.getText()}` : undefined;
}

// One site found, before its key: its node, file and what found it.
interface Found {
  readonly node: Node;
  readonly file: string;
  readonly group?: string;
  readonly declaredIn?: string;
  readonly match?: TypeMatch;
}

// The `--in-scope` names the checker resolves to a value at each node, in one batch.
function namesInScope(world: NativeWorld, nodes: readonly Node[], names: readonly string[]): readonly (readonly string[])[] {
  if (names.length === 0) {
    return nodes.map(() => []);
  }
  const { checker } = world;
  const answers = world.batch(nodes.flatMap((node) => names.map((name) => checker.resolveName.gen(name, SymbolFlags.Value, node, false))));
  return nodes.map((_, at) => names.filter((_name, index) => answers[at * names.length + index] !== undefined));
}

// Keys every site by file, enclosing names and kind, in source order.
function keyed(found: readonly Found[], world: NativeWorld, names: readonly string[]): readonly PlannedSite[] {
  const slots = new Slots();
  const sorted = found.toSorted((a, b) => a.file.localeCompare(b.file) || a.node.getStart() - b.node.getStart());
  const resolvable = namesInScope(
    world,
    sorted.map(({ node }) => node),
    names,
  );
  const ordinals = new Map<string, number>();
  return sorted.map(({ node, file, group, declaredIn, match }, at) => {
    const source = node.getSourceFile();
    const start = node.getStart(source);
    const kind = referenceKind(node);
    const scope = `${file}${KEY_JOIN}${enclosingNames(node)}`;
    const counted = `${scope}${KEY_JOIN}${kind}`;
    const ordinal = ordinals.get(counted) ?? 0;
    ordinals.set(counted, ordinal + 1);
    const context = contextOf(node, slots);
    const rowKey = rowKeyOf(node, kind, file);
    return {
      key: `${scope}${KEY_JOIN}${String(ordinal)}`,
      path: file,
      line: editorLineOf(source, start),
      column: editorColumnOf(source, start) + 1,
      kind,
      context: contextShape(context.steps),
      signature: contextSignature(context.steps),
      hides: hidingTags(node, group),
      ...(rowKey === undefined ? {} : { rowKey }),
      ...(names.length === 0 ? {} : { inScope: resolvable[at] ?? [] }),
      ...(group === undefined ? {} : { group }),
      ...(declaredIn === undefined ? {} : { declaredIn }),
      ...(match === undefined ? {} : { match }),
    };
  });
}

function tally<K extends string>(keys: readonly K[], values: readonly K[]): Partial<Record<K, number>> {
  const counts: Partial<Record<K, number>> = {};
  for (const key of keys) {
    const count = values.filter((value) => value === key).length;
    if (count > 0) {
      counts[key] = count;
    }
  }
  return counts;
}

function censusOf(sites: readonly PlannedSite[]): readonly CensusRow[] {
  return [...Map.groupBy(sites, ({ context }) => context)]
    .map(([context, held]) => ({
      context,
      sites: held.length,
      kinds: tally(
        REFERENCE_KINDS,
        held.map(({ kind }) => kind),
      ),
      hides: tally(
        HIDING_TAGS,
        held.flatMap(({ hides }) => hides),
      ),
      samples: held.slice(0, SHOWN_SAMPLES).map(({ path, line }) => `${path}:${String(line)}`),
    }))
    .sort((a, b) => b.sites - a.sites || a.context.localeCompare(b.context));
}

/** The declaration name a target `<path>#<declaration path>` names; the first in source order when overloads share it.
 *  @throws When the file is not in the merged program, or no declaration has that path. */
function targetName(world: NativeWorld, target: string): { readonly name: Node; readonly file: string; readonly source: SourceFile } {
  const at = target.indexOf(TARGET_JOIN);
  const file = target.slice(0, at);
  const path = target.slice(at + 1);
  const source = at === -1 ? undefined : world.source(file);
  if (source === undefined) {
    throw new Error(`${target}: expected <path>#<declaration path> with a path the merged program holds`);
  }
  let found: Node | undefined;
  eachDescendant([source], (node) => {
    const name = DECLARING.has(node.kind) ? nameOf(node) : undefined;
    if (found === undefined && name !== undefined && declarationPath(node) === path) {
      found = name;
    }
  });
  if (found === undefined) {
    throw new Error(`${target}: no declaration in ${file} has the path ${path}`);
  }
  return { name: found, file, source };
}

const lineLabel = (file: string, source: SourceFile, node: Node): string => `${file}:${String(editorLineOf(source, node.getStart(source)))}`;

function* resolved(handles: readonly NodeHandle[]): APIRequestGenerator<(Node | undefined)[]> {
  const nodes: (Node | undefined)[] = [];
  for (const handle of handles) {
    nodes.push(yield* handle.resolve.gen());
  }
  return nodes;
}

// Where a group's symbol is declared, by its definition's file.
function* declaredInOf(world: NativeWorld, handle: NodeHandle): APIRequestGenerator<string> {
  if (world.fileOf(handle) !== null) {
    return OURS;
  }
  if (yield* world.isDefaultLibrary(handle)) {
    return DEFAULT_LIBRARY;
  }
  return (yield* world.packageOf(handle)) ?? OUTSIDE;
}

// A group's label: `own` when its symbol is the target, or an import or re-export of it under the target's own name;
// else its symbol's name, so a renaming import and a relative's group (a union sibling, a base member) show apart.
function* groupLabel(
  world: NativeWorld,
  group: ReferencedSymbolEntry,
  target: { readonly name: string; readonly keys: ReadonlySet<string> },
): APIRequestGenerator<string> {
  if (group.symbol === undefined) {
    return OWN_GROUP;
  }
  const reached = yield* aliasTarget(world.checker, group.symbol);
  const reaches = reached !== undefined && declarationKeys(reached).some((key) => target.keys.has(key));
  return reaches && group.symbol.name === target.name ? OWN_GROUP : group.symbol.name;
}

const noneUnplaced = (): Record<UnplacedReason, number> => ({ "outside-scope": 0, "outside-program": 0, "unresolved-node": 0 });

const scannedIn = (world: NativeWorld, scope: WalkScope): readonly SourceFile[] => world.files.filter((each) => inScope(scope, world.fileOfSource(each)));

// A reference's file and node as a site, or the reason it is none.
function placeOf(
  file: string | null,
  node: Node | undefined,
  scope: WalkScope,
): { readonly file: string; readonly node: Node; readonly place: string } | { readonly reason: UnplacedReason } {
  if (file === null) {
    return { reason: "outside-program" };
  }
  if (node === undefined) {
    return { reason: "unresolved-node" };
  }
  return inScope(scope, file) ? { file, node, place: `${file}:${String(node.pos)}:${String(node.end)}` } : { reason: "outside-scope" };
}

interface PlanAsk {
  readonly asked: string;
  readonly scope: WalkScope;
  readonly names: readonly string[];
}

// Every in-scope site find-references gives the declaration `name`, each group labelled, and the rest by reason.
function referenceSites(
  world: NativeWorld,
  name: Node,
  scope: WalkScope,
): { readonly found: readonly Found[]; readonly unplaced: Record<UnplacedReason, number> } {
  const [symbol] = world.symbolsAt([name]);
  const target = { name: symbol?.name ?? "", keys: new Set(symbol === undefined ? [] : declarationKeys(symbol)) };
  const [groups = []] = world.batch([world.referencedSymbolsOf(name)]);
  const labels = world.batch(groups.map((group) => groupLabel(world, group, target)));
  // The asked symbol's own groups first, so a site two groups hold is keyed as its own.
  const ordered = groups
    .map((group, at) => ({ group, label: labels[at] ?? OWN_GROUP }))
    .toSorted((a, b) => Number(b.label === OWN_GROUP) - Number(a.label === OWN_GROUP));
  const nodes = world.batch(ordered.map(({ group }) => resolved(group.references)));
  const homes = world.batch(ordered.map(({ group }) => declaredInOf(world, group.definition)));
  const seen = new Set<string>();
  const found: Found[] = [];
  const unplaced = noneUnplaced();
  for (const [at, { group, label }] of ordered.entries()) {
    for (const [index, handle] of group.references.entries()) {
      const placed = placeOf(world.fileOf(handle), nodes[at]?.[index], scope);
      if ("reason" in placed) {
        unplaced[placed.reason] += 1;
      } else if (!seen.has(placed.place)) {
        seen.add(placed.place);
        found.push({ node: placed.node, file: placed.file, group: label, declaredIn: homes[at] ?? OURS });
      }
    }
  }
  return { found, unplaced };
}

function symbolPlan(world: NativeWorld, { asked, scope, names }: PlanAsk): TargetPlan {
  const { name, file, source } = targetName(world, asked);
  const { found, unplaced } = referenceSites(world, name, scope);
  const sites = keyed(found, world, names);
  return {
    asked,
    mode: "symbol",
    declared: lineLabel(file, source, name),
    rowKey: `${file}${ROW_JOIN}${declarationPath(name.parent)}`,
    scanned: scannedIn(world, scope).length,
    sites,
    kinds: tally(
      REFERENCE_KINDS,
      sites.map(({ kind }) => kind),
    ),
    census: censusOf(sites),
    unplaced,
  };
}

// How `type` holds the target: itself, or a union holding every arm of it.
function* holds(type: Type, target: Type, arms: ReadonlySet<number>): APIRequestGenerator<TypeMatch | null> {
  if (type.id === target.id) {
    return "exact";
  }
  if (!type.isUnionType()) {
    return null;
  }
  const ids = new Set((yield* constituents(type)).map(({ id }) => id));
  return [...arms].every((arm) => ids.has(arm)) ? "within" : null;
}

// A type-mode candidate: a name, a call (what it returns) and a string literal (what its context asks for).
const isTypeCandidate = (node: Node): boolean => isIdentifier(node) || isCallExpression(node);
const isLiteralCandidate = (node: Node): node is StringLiteral | NoSubstitutionTemplateLiteral =>
  isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);

// Files a type pass reads per round: each round's answers are released before the next, so the pass holds one round's.
const TYPE_FILES_PER_ROUND = 64;

function typePlan(world: NativeWorld, { asked, scope, names: inScopeNames }: PlanAsk): TargetPlan {
  const { name, file, source } = targetName(world, asked);
  const { checker } = world;
  const [target] = world.batch([
    (function* (): APIRequestGenerator<{ readonly type: Type; readonly arms: ReadonlySet<number> } | undefined> {
      const symbol = yield* checker.getSymbolAtLocation.gen(name);
      if (symbol === undefined) {
        return undefined;
      }
      const type = yield* checker.getDeclaredTypeOfSymbol.gen(symbol);
      return { type, arms: new Set((yield* constituents(type)).map(({ id }) => id)) };
    })(),
  ]);
  if (target === undefined) {
    throw new Error(`${asked}: the checker names no symbol at the declaration`);
  }
  const files = scannedIn(world, scope);
  // The type's own references first (its imports and annotations), then every value the checker types as it.
  const references = referenceSites(world, name, scope);
  const found: Found[] = [...references.found];
  const placed = new Set(found.map(({ node, file: path }) => `${path}:${String(node.pos)}:${String(node.end)}`));
  for (let start = 0; start < files.length; start += TYPE_FILES_PER_ROUND) {
    const names: Node[] = [];
    const literals: (StringLiteral | NoSubstitutionTemplateLiteral)[] = [];
    eachDescendant(files.slice(start, start + TYPE_FILES_PER_ROUND), (node) => {
      if (isTypeCandidate(node)) {
        names.push(node);
      } else if (isLiteralCandidate(node)) {
        literals.push(node);
      }
    });
    const nameTypes = world.typesAt(names);
    const literalTypes = world.contextualTypes(literals);
    const matches = world.batch([
      ...nameTypes.map((type) => holds(type, target.type, target.arms)),
      ...literalTypes.map((type) => (type === undefined ? none() : holds(type, target.type, target.arms))),
    ]);
    for (const [at, node] of [...names, ...literals].entries()) {
      const match = matches[at];
      const path = world.fileOfSource(node.getSourceFile());
      if (match !== null && match !== undefined && !placed.has(`${path}:${String(node.pos)}:${String(node.end)}`)) {
        found.push({ node, file: path, match });
      }
    }
    world.releaseAnswers();
  }
  const sites = keyed(found, world, inScopeNames);
  return {
    asked,
    mode: "type",
    declared: lineLabel(file, source, name),
    rowKey: `${file}${ROW_JOIN}${declarationPath(name.parent)}`,
    scanned: files.length,
    sites,
    kinds: tally(
      REFERENCE_KINDS,
      sites.map(({ kind }) => kind),
    ),
    census: censusOf(sites),
    unplaced: references.unplaced,
  };
}

// biome-ignore lint/correctness/useYield: a request generator that asks nothing answers at once.
function* none(): APIRequestGenerator<null> {
  return null;
}

function checkOf(targets: readonly TargetPlan[], touched: readonly string[]): Record<CheckVerdict, readonly string[]> {
  const planned = new Set(targets.flatMap(({ sites }) => sites.map(({ key }) => key)));
  const named = new Set(touched);
  return {
    confirmed: touched.filter((key) => planned.has(key)),
    refuted: touched.filter((key) => !planned.has(key)),
    unresolved: [...planned].filter((key) => !named.has(key)),
  };
}

/** What a site plan asks: symbols and types as `<path>#<declaration path>`, the prefixes whose sites it keeps, the
 *  names to resolve at each site, and the keys a codemod touched, to check against the plan. */
export interface SitesAsk {
  readonly symbols: readonly string[];
  readonly types: readonly string[];
  readonly files: WalkScope;
  readonly inScope: readonly string[];
  readonly check: readonly string[] | null;
}

/** The site plan of every asked symbol and type over the session's merged program. */
export function sitesPass(world: NativeWorld, ask: SitesAsk): SitesReport {
  const plan = (asked: string): PlanAsk => ({ asked, scope: ask.files, names: ask.inScope });
  const targets = [...ask.symbols.map((asked) => symbolPlan(world, plan(asked))), ...ask.types.map((asked) => typePlan(world, plan(asked)))];
  return {
    keyRule: KEY_RULE,
    kinds: REFERENCE_KINDS,
    scope: ask.files,
    targets,
    worldsApart: programsApart(world.worldConfigs),
    check: ask.check === null ? null : checkOf(targets, ask.check),
    limits: SITE_LIMITS,
  };
}
