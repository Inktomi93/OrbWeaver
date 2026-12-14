// `pnpm unwired graph-sites`: every site of a symbol, from the checker's find-references, or of a type, from the
// checker's type at each name, call and string literal; written as the site plan a codemod reads.
//
// - A site key is `<path>#<enclosing names>#<reference kind>#<ordinal>`. The enclosing names follow the codemod side's rule
//   (`enclosingNames` in `tooling/src/codemods/lib/site-key.ts`): a function, generator, method or class
//   declaration names itself, and a variable declarator or object literal member whose value is a function expression or
//   an arrow takes its own name. A declaration with no body, an abstract class, a class field and a generator
//   expression name nothing, since the tree-sitter grammar gives them other node kinds. `module` stands for no name.
// - The ordinal counts the sites of the same reference kind (REFERENCE_KINDS) in that enclosing path, in source order:
//   calls among calls, imports among imports. Both sides compute a kind from syntax alone; the codemod side cannot list
//   every checker reference (a re-export, a type position, a doc comment), so a count over all of them could never match.
//   The kind is part of the key, since an ordinal counted per kind repeats across kinds; a plan with a key twice is refused.
// - A key never carries a line: an edit above a site leaves its key alone. Line and column are for display.
// - A declaration, import or export site also carries its row key under docs/law/unwired-fields-scan.md "Row keys and
//   the review ledger": `file:Home.member` or `file:name`, which names no line, offset or ordinal either.
// - The syntax context is the census's own (./census.ts `contextOf`), so a plan row and a census shape use one
//   vocabulary.
// - A local the target is destructured or assigned into is followed to a fixpoint, each local once and with no depth
//   bound: an alias of an alias is as much a site as the first.
// - A member target also reads its quoted spellings through the literal search (../engine/literal-hits.ts `searchLiterals`),
//   which keeps a string only where the checker ties it to the member, and each constant spelling the member, to the
//   element accesses it keys. Find-references links neither.

import { extname } from "node:path";
import type {
  AsExpression,
  Node,
  NonNullExpression,
  NoSubstitutionTemplateLiteral,
  ParenthesizedExpression,
  SatisfiesExpression,
  SourceFile,
  StringLiteral,
} from "@typescript/native/ast";
import {
  getTokenAtPosition,
  isArrayBindingPattern,
  isArrowFunction,
  isAsExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isExpression,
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
  isLiteralTypeNode,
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
  isTypeReferenceNode,
  isVariableDeclaration,
  ModifierFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, NodeHandle, ReferencedSymbolEntry, Type } from "@typescript/native/sync";
import { SymbolFlags, TypeFlags } from "@typescript/native/sync";
import { editorColumnOf, editorLineOf } from "../../floor/typescript/editor-lines.ts";
import type { CoupledDecl } from "../engine/coupled.ts";
import { COUPLED_LEFT_OUT, coupledOf } from "../engine/coupled.ts";
import type { WalkScope } from "../engine/files-scope.ts";
import { inScope } from "../engine/files-scope.ts";
import type { FileType, HitKind, LiteralSearch } from "../engine/literal-hits.ts";
import { fileType, GIT_GREP_FLAGS, HIT_KINDS as HIT_KIND_ORDER, searchLiterals, WORD_GREP_FLAGS } from "../engine/literal-hits.ts";
import type { NativeWorld } from "../engine/native.ts";
import { aliasTarget, constituents, DEFAULT_LIBRARY, declarationKeys, eachDescendant, hasFlag, sameNode, slotProperties } from "../engine/native.ts";
import type { GraphLog, GraphOptions } from "../engine/options.ts";
import { FRESH_BUILD } from "../engine/options.ts";
import { allOf, symbolsAtOf } from "../engine/resolve.ts";
import type { WithSession, WorldOptions } from "../engine/session.ts";
import { NO_SITES, session, worldSession } from "../engine/session.ts";
import type { GraphFacts } from "../engine/state.ts";
import { programsApart } from "../engine/worlds.ts";
import { DOM_BUILD } from "../scans/dom/dom.ts";
import { contextOf, contextShape, contextSignature, Slots } from "./census.ts";
import type { DryRunEdit, EditTrialReport, PlannedPlace } from "./edit-trial.ts";
import { editTrial } from "./edit-trial.ts";
import type { BlameOptions, Provenance, Sweep } from "./provenance.ts";
import { FileTexts, originsOf, windowOf } from "./provenance.ts";
import type { Reconcile, ReconcileAsk } from "./reconcile.ts";
import { reconcileOf } from "./reconcile.ts";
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
 * `rebound`: a use of a local the target was destructured or assigned into, at any depth, which find-references does not
 * link back (`const { getLog } = await import(...)`). `string-key`: a string that spells a member by its text.
 */
export const HIDING_TAGS = ["alias", "destructure", "computed-key", "hand-off", "rebound", "string-key"] as const;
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
  /** `--provenance`: the commit that last wrote the site's line, its scope and the lines around it. */
  readonly provenance?: Provenance;
}

/** One text-only occurrence: `path:line`, where it sits by the literal search's own classifier (../engine/literal-hits.ts
 *  `HIT_KINDS`), how its file is read, and its enclosing symbol path where the program holds the file. */
export interface TextHit {
  readonly at: string;
  readonly kind: HitKind;
  readonly fileType: FileType;
  readonly scope: string | null;
  readonly provenance?: Provenance;
}

/** What the text pass read: the tracked files `git ls-files` lists, the files a hit sits in, the ignored paths it left
 *  out, and the grep it ran. */
export interface TextReceipt {
  readonly searched: number;
  readonly matched: number;
  readonly ignored: number;
  readonly args: readonly string[];
}

/** The second method: every occurrence of the target's last name in the tracked tree on a line that holds no site. */
export interface TextOnly {
  readonly receipt: TextReceipt;
  /** Each in-scope TypeScript `path:line`. */
  readonly typescript: readonly string[];
  /** Every other file's `path:line`, by extension, over the whole tree: docs, styles, configs and markup. */
  readonly byExtension: Readonly<Record<string, readonly string[]>>;
  /** The occurrences by where they sit. */
  readonly kinds: Readonly<Partial<Record<HitKind, number>>>;
  readonly hits: readonly TextHit[];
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
  /** The second method (a comment, a string, another binding of the name, a doc); null for a root with no git checkout. */
  readonly textOnly?: TextOnly | null;
  /** The run's positive control: the target's own declaration among its sites, when its file is in scope. */
  readonly control?: TargetControl;
  /** Whether the string-key pass ran: a member target in a git checkout. */
  readonly stringKeys: StringKeyPass;
  /** `--coupled`: each declaration the built graph ties the target to (../engine/coupled.ts). */
  readonly coupled?: readonly CoupledDecl[];
}

/** Whether a target's string-key pass searched, or why it did not. */
export const STRING_KEY_PASSES = ["searched", "no-git", "not-a-member"] as const;
export type StringKeyPass = (typeof STRING_KEY_PASSES)[number];

/** Whether a target found its own declaration, which find-references always answers. */
export const TARGET_CONTROLS = ["declaration-found", "declaration-missing", "out-of-scope"] as const;
export type TargetControl = (typeof TARGET_CONTROLS)[number];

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
  /** The edit trial of a codemod dry run; null without `--trial`. */
  readonly trial: EditTrialReport | null;
  /** `--coupled`: the graph relations the closure does not follow, with the reason; null without `--coupled`. */
  readonly coupledLeftOut: typeof COUPLED_LEFT_OUT | null;
  /** `--reconcile`: the codemod's keys against the plan; null without `--reconcile`. */
  readonly reconcile: Reconcile<ReferenceKind, HidingTag> | null;
  /** `--provenance`: the files blamed, the untracked files skipped, the wall time and the sweeps blame walked past; null
   *  without it. */
  readonly blame: { readonly files: number; readonly untracked: number; readonly wallMs: number; readonly sweeps: readonly Sweep[] } | null;
  readonly limits: readonly string[];
}

const KEY_RULE =
  "<path from the repository root>#<enclosing names, outermost first, joined by '.', or 'module'>#<reference kind>#<0-based ordinal among sites of that kind in that enclosing path, in source order>";

const SITE_LIMITS: readonly string[] = [
  "Symbol mode sees what find-references links to the declaration, the locals it is bound into, and for a member, each string the checker ties to it and each element access keyed by a constant spelling it: a key under a keyof constraint and a name read from data are no site.",
  "The string-key pass needs a git checkout (stringKeys: no-git) and follows a constant to its element accesses only, never through a second binding.",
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
const TYPESCRIPT_FILE = /\.[cm]?tsx?$/u;
const NO_EXTENSION = "(none)";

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

const isWrapper = (node: Node): node is ParenthesizedExpression | AsExpression | SatisfiesExpression | NonNullExpression =>
  isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node);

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
export function hidingTags(node: Node, group: string | undefined, rebound = false): readonly HidingTag[] {
  const tests: Readonly<Record<HidingTag, () => boolean>> = {
    alias: () => (!rebound && group !== undefined && group !== OWN_GROUP) || isRenamingSpecifier(node),
    destructure: () => within(node, (at) => isObjectBindingPattern(at) || isArrayBindingPattern(at)),
    "computed-key": () => isComputedKey(node),
    "hand-off": () => isHandedOff(node),
    rebound: () => rebound,
    "string-key": () => isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node),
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
  /** Reached through a local the target was bound into, one step past find-references. */
  readonly rebound?: boolean;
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

/** The site key rule, the one home the codemod side matches: every site in `found` keyed
 *  `<path>#<enclosing names>#<reference kind>#<ordinal>` ({@link enclosingNames}), the ordinal counting the sites of
 *  the same {@link referenceKind} in that scope in source order; each with its place, for keying an error to it.
 *  @throws When two sites get one key: a plan that names a site twice hides the second from `--check`. */
function keySites(
  found: readonly Found[],
  world: NativeWorld,
  names: readonly string[],
): { readonly sites: readonly PlannedSite[]; readonly places: readonly PlannedPlace[] } {
  const slots = new Slots();
  const starts = new Map(found.map((each) => [each, each.node.getStart(each.node.getSourceFile())]));
  const sorted = found.toSorted((a, b) => a.file.localeCompare(b.file) || (starts.get(a) ?? 0) - (starts.get(b) ?? 0));
  const resolvable = namesInScope(
    world,
    sorted.map(({ node }) => node),
    names,
  );
  const ordinals = new Map<string, number>();
  const places: PlannedPlace[] = [];
  const sites = sorted.map(({ node, file, group, declaredIn, match, rebound }, at): PlannedSite => {
    const source = node.getSourceFile();
    const start = node.getStart(source);
    const kind = referenceKind(node);
    const scope = `${file}${KEY_JOIN}${enclosingNames(node)}`;
    const counted = `${scope}${KEY_JOIN}${kind}`;
    const ordinal = ordinals.get(counted) ?? 0;
    ordinals.set(counted, ordinal + 1);
    const context = contextOf(node, slots);
    const rowKey = rowKeyOf(node, kind, file);
    const key = `${counted}${KEY_JOIN}${String(ordinal)}`;
    places.push({ key, file, start, end: node.end, statement: { start: context.statement.pos, end: context.statement.end } });
    return {
      key,
      path: file,
      line: editorLineOf(source, start),
      column: editorColumnOf(source, start) + 1,
      kind,
      context: contextShape(context.steps),
      signature: contextSignature(context.steps),
      hides: hidingTags(node, group, rebound === true),
      ...(rowKey === undefined ? {} : { rowKey }),
      ...(names.length === 0 ? {} : { inScope: resolvable[at] ?? [] }),
      ...(group === undefined ? {} : { group }),
      ...(declaredIn === undefined ? {} : { declaredIn }),
      ...(match === undefined ? {} : { match }),
    };
  });
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { key } of sites) {
    (seen.has(key) ? twice : seen).add(key);
  }
  if (twice.size > 0) {
    throw new Error(`the site plan keys two sites alike: ${[...twice].join(", ")}`);
  }
  return { sites, places };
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
  return yield* allOf(handles.map((handle) => handle.resolve.gen()));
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
  /** The literal search over the tracked tree, run once for every target's names; null without a git checkout. */
  readonly search: (name: string) => LiteralSearch | null;
  readonly asked: string;
  readonly scope: WalkScope;
  readonly names: readonly string[];
  readonly facts: GraphFacts | null;
}

// Every in-scope site find-references gives the declaration `name`, each group labelled, and the rest by reason.
function* referenceSites(world: NativeWorld, name: Node, scope: WalkScope): APIRequestGenerator<ReferenceSites> {
  const [symbol] = yield* symbolsAtOf(world, [name]);
  const target = { name: symbol?.name ?? "", keys: new Set(symbol === undefined ? [] : declarationKeys(symbol)) };
  const groups = yield* world.referencedSymbolsOf(name);
  const labels = yield* allOf(groups.map((group) => groupLabel(world, group, target)));
  // The asked symbol's own groups first, so a site two groups hold is keyed as its own.
  const ordered = groups
    .map((group, at) => ({ group, label: labels[at] ?? OWN_GROUP }))
    .toSorted((a, b) => Number(b.label === OWN_GROUP) - Number(a.label === OWN_GROUP));
  const collected = new Collected(world, scope);
  let reached = yield* collected.add(ordered, false);
  // Past find-references to a fixpoint: the uses of each local the target was destructured or assigned into, then of each
  // local those were bound into. Each local is followed once, so a cycle of assignments ends.
  const followed = new Set<string>();
  while (reached.length > 0) {
    const locals = reached.flatMap(({ node, file }) => {
      const local = boundLocal(node);
      const place = local === undefined ? "" : `${file}:${String(local.pos)}`;
      if (local === undefined || followed.has(place)) {
        return [];
      }
      followed.add(place);
      return [local];
    });
    const localGroups = yield* allOf(locals.map((local) => world.referencedSymbolsOf(local)));
    reached = yield* collected.add(
      localGroups.flatMap((held, at) => held.map((group) => ({ group, label: locals[at]?.getText() ?? OWN_GROUP }))),
      true,
    );
  }
  return { found: collected.found, unplaced: collected.unplaced };
}

interface ReferenceSites {
  readonly found: readonly Found[];
  readonly unplaced: Record<UnplacedReason, number>;
}

// The sites of labelled groups, each place once, and the references that are no site by reason.
class Collected {
  readonly found: Found[] = [];
  readonly unplaced = noneUnplaced();
  readonly #seen = new Set<string>();
  readonly #world: NativeWorld;
  readonly #scope: WalkScope;

  constructor(world: NativeWorld, scope: WalkScope) {
    this.#world = world;
    this.#scope = scope;
  }

  /** Add each group's references; returns the sites this call found first. */
  *add(groups: readonly { readonly group: ReferencedSymbolEntry; readonly label: string }[], rebound: boolean): APIRequestGenerator<readonly Found[]> {
    const before = this.found.length;
    const world = this.#world;
    const nodes = yield* allOf(groups.map(({ group }) => resolved(group.references)));
    const homes = yield* allOf(groups.map(({ group }) => declaredInOf(world, group.definition)));
    for (const [at, { group, label }] of groups.entries()) {
      const declaredIn = homes[at] ?? OURS;
      for (const [index, handle] of group.references.entries()) {
        this.#place(placeOf(world.fileOf(handle), nodes[at]?.[index], this.#scope), { group: label, declaredIn, rebound });
      }
    }
    return this.found.slice(before);
  }

  #place(placed: ReturnType<typeof placeOf>, found: { readonly group: string; readonly declaredIn: string; readonly rebound: boolean }): void {
    if ("reason" in placed) {
      // A rebound local's own references outside scope say nothing about the target.
      this.unplaced[placed.reason] += found.rebound ? 0 : 1;
    } else if (!this.#seen.has(placed.place)) {
      this.#seen.add(placed.place);
      const { rebound, ...rest } = found;
      this.found.push({ node: placed.node, file: placed.file, ...rest, ...(rebound ? { rebound } : {}) });
    }
  }
}

// The local a reference is bound into: the name a destructure gives it, or the declarator it initializes whole.
function boundLocal(node: Node): Node | undefined {
  const { parent } = node;
  const local = isBindingElement(parent) ? parent.name : undefined;
  if (local !== undefined && isIdentifier(local)) {
    return local;
  }
  const value = accessOf(node);
  return isVariableDeclaration(value.parent) && sameNode(value.parent.initializer, value) && isIdentifier(value.parent.name) ? value.parent.name : undefined;
}

// Declarations whose name is a member's: the string-key pass reads their quoted spellings.
const MEMBER_DECLARATIONS = new Set<SyntaxKind>([
  SyntaxKind.PropertySignature,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.MethodSignature,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.GetAccessor,
  SyntaxKind.SetAccessor,
  SyntaxKind.EnumMember,
]);

// The text a member is read by: its identifier, or its quoted name. A computed or private name has none a string spells.
function memberText(name: Node): string | undefined {
  if (!MEMBER_DECLARATIONS.has(name.parent.kind)) {
    return undefined;
  }
  return isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;
}

// The constant a string spells whole: `const KEY = "role"`, through `as const`, parentheses and `satisfies`.
function constantOf(token: Node): Node | undefined {
  let value = token;
  while (isWrapper(value.parent)) {
    value = value.parent;
  }
  const { parent } = value;
  return isVariableDeclaration(parent) && sameNode(parent.initializer, value) && isIdentifier(parent.name) ? parent.name : undefined;
}

// The value an element access keyed by `key` reads its member off, with parentheses and assertions taken off.
function keyedReceiver(key: Node): Node | undefined {
  const access = key.parent;
  if (!(isElementAccessExpression(access) && sameNode(access.argumentExpression, key))) {
    return undefined;
  }
  let value: Node = access.expression;
  while (isWrapper(value)) {
    value = value.expression;
  }
  return value;
}

// The literal search of a member target's text: null for a target that is no member, or without a git checkout.
function memberSearch(texts: PlanAsk["search"], name: Node): { readonly text: string; readonly search: LiteralSearch } | null {
  const text = memberText(name);
  const search = text === undefined ? null : texts(text);
  return text === undefined || search === null ? null : { text, search };
}

// The member's quoted spellings the checker ties to it, each string a `keyof` slot types beside a value the member
// belongs to, and each constant that spells it whole with the element accesses it keys. Null without a search.
function* stringKeySites(
  world: NativeWorld,
  searched: ReturnType<typeof memberSearch>,
  name: Node,
  scope: WalkScope,
): APIRequestGenerator<readonly Found[] | null> {
  if (searched === null) {
    return null;
  }
  const { text, search } = searched;
  const [symbol] = yield* symbolsAtOf(world, [name]);
  const member: MemberAsk = { keys: new Set(symbol === undefined ? [] : declarationKeys(symbol)), text, scope };
  const held = (search.hits.get(text) ?? []).flatMap((hit) => {
    const token = hitToken(world, hit, scope);
    return token === undefined ? [] : [{ file: hit.file, token, ties: [...(search.resolved.get(hit) ?? []), ...(search.owned.get(hit) ?? [])] }];
  });
  const owned = held.filter(({ ties }) => ties.some((key) => member.keys.has(key)));
  const ownedSet = new Set(owned);
  const rest = held.filter((each) => !ownedSet.has(each) && isLiteralCandidate(each.token));
  const keyed = yield* keyofSpelled(world, rest, member);
  const constants = yield* constantKeyed(
    world,
    rest.flatMap(({ token }) => constantOf(token) ?? []),
    member,
  );
  const spelled = rest.filter(({ token }) => {
    const constant = constantOf(token);
    return constant !== undefined && constants.keying.has(constant);
  });
  return [...[...owned, ...keyed, ...spelled].map(({ token, file }): Found => ({ node: token, file, group: OWN_GROUP })), ...constants.uses];
}

// What the string-key pass asks of a member: its declarations, its text and the scope its sites keep to.
interface MemberAsk {
  readonly keys: ReadonlySet<string>;
  readonly text: string;
  readonly scope: WalkScope;
}

// The token a literal hit sits on, for an in-scope hit in a file the program holds.
function hitToken(
  world: NativeWorld,
  hit: { readonly file: string; readonly offset: number | null; readonly graph: boolean },
  scope: WalkScope,
): Node | undefined {
  const source = hit.graph && hit.offset !== null && inScope(scope, hit.file) ? world.source(hit.file) : undefined;
  return source === undefined || hit.offset === null ? undefined : getTokenAtPosition(source, hit.offset);
}

// The values or types a string sits beside as a key: the other type arguments of `Pick<Row, "role">`, or the other
// arguments of a call whose parameter types the string as something narrower than `string`.
function keySiblings(token: Node): { readonly siblings: readonly Node[]; readonly call: boolean } {
  const { parent } = token;
  const reference = isLiteralTypeNode(parent) ? parent.parent : undefined;
  if (reference !== undefined && isTypeReferenceNode(reference)) {
    return { siblings: (reference.typeArguments ?? []).filter((argument) => !sameNode(argument, parent)), call: false };
  }
  if (isCallExpression(parent) && parent.arguments.some((argument) => sameNode(argument, token))) {
    return { siblings: parent.arguments.filter((argument) => !sameNode(argument, token)), call: true };
  }
  return { siblings: [], call: false };
}

// The strings a `keyof` slot types: beside a value or type whose `text` member is the target, in a slot that is no plain
// `string`. A string handed to a plain `string` parameter beside the value is data, not a key.
function* keyofSpelled<T extends { readonly token: Node }>(
  world: NativeWorld,
  candidates: readonly T[],
  { keys, text }: MemberAsk,
): APIRequestGenerator<readonly T[]> {
  const { checker } = world;
  const answers = yield* allOf(
    candidates.map(function* ({ token }): APIRequestGenerator<boolean> {
      const { siblings, call } = keySiblings(token);
      if (siblings.length === 0) {
        return false;
      }
      const slot = call && isExpression(token) ? yield* checker.getContextualType.gen(token) : undefined;
      if (call && (slot === undefined || hasFlag(slot.flags, TypeFlags.String))) {
        return false;
      }
      for (const sibling of siblings) {
        const members = yield* slotProperties(checker, yield* checker.getTypeAtLocation.gen(sibling), text);
        if (members.some((member) => declarationKeys(member).some((key) => keys.has(key)))) {
          return true;
        }
      }
      return false;
    }),
  );
  return candidates.filter((_, at) => answers[at] === true);
}

// Each in-scope use of a constant as an element access's key on a value whose `text` member is the target, and the
// constants that key at least one: a constant no access keys by is only a string.
function* constantKeyed(
  world: NativeWorld,
  constants: readonly Node[],
  { keys, text, scope }: MemberAsk,
): APIRequestGenerator<{ readonly uses: readonly Found[]; readonly keying: ReadonlySet<Node> }> {
  const groups = yield* allOf(constants.map((constant) => world.referencedSymbolsOf(constant)));
  const handles = groups.flatMap((held, owner) => held.flatMap(({ references }) => references.map((handle) => ({ handle, owner }))));
  const nodes = yield* resolved(handles.map(({ handle }) => handle));
  const uses = handles.flatMap(({ handle, owner }, at) => {
    const placed = placeOf(world.fileOf(handle), nodes[at], scope);
    const receiver = "reason" in placed ? undefined : keyedReceiver(placed.node);
    return "reason" in placed || receiver === undefined ? [] : [{ ...placed, receiver, owner }];
  });
  const { checker } = world;
  const members = yield* allOf(
    uses.map(function* ({ receiver }) {
      return yield* slotProperties(checker, yield* checker.getTypeAtLocation.gen(receiver), text);
    }),
  );
  const keying = uses.filter((_, at) => (members[at] ?? []).some((member) => declarationKeys(member).some((key) => keys.has(key))));
  return {
    uses: keying.map(({ node, file }) => ({ node, file, group: OWN_GROUP })),
    keying: new Set(keying.flatMap(({ owner }) => constants[owner] ?? [])),
  };
}

// A target's plan, and its sites' places for the edit trial.
interface Planned {
  readonly plan: TargetPlan;
  readonly places: readonly PlannedPlace[];
}

// A symbol target's find-references sites and string-key sites: every symbol target's walk settles in one batch.
interface SymbolWalk {
  readonly references: ReferenceSites;
  readonly keyed: readonly Found[] | null;
}

function* symbolWalk(world: NativeWorld, name: Node, searched: ReturnType<typeof memberSearch>, scope: WalkScope): APIRequestGenerator<SymbolWalk> {
  return { references: yield* referenceSites(world, name, scope), keyed: yield* stringKeySites(world, searched, name, scope) };
}

function symbolPlan(
  world: NativeWorld,
  { asked, scope, names, facts }: PlanAsk,
  { name, file, source }: ReturnType<typeof targetName>,
  { references, keyed }: SymbolWalk,
): Planned {
  const placed = new Set(references.found.map(({ node, file: path }) => `${path}:${String(node.pos)}:${String(node.end)}`));
  const found = [...references.found, ...(keyed ?? []).filter(({ node, file: path }) => !placed.has(`${path}:${String(node.pos)}:${String(node.end)}`))];
  const { sites, places } = keySites(found, world, names);
  const plan: TargetPlan = {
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
    unplaced: references.unplaced,
    stringKeys: stringKeyPass(name, keyed),
    ...coupledPart(world, facts, name),
  };
  return { plan, places };
}

const stringKeyPass = (name: Node, keyed: readonly Found[] | null): StringKeyPass => {
  if (keyed !== null) {
    return "searched";
  }
  return memberText(name) === undefined ? "not-a-member" : "no-git";
};

// `--coupled`: the declarations the built graph ties the target's declaration to.
const coupledPart = (world: NativeWorld, facts: GraphFacts | null, name: Node): { readonly coupled?: readonly CoupledDecl[] } =>
  facts === null
    ? {}
    : {
        coupled: coupledOf(
          world,
          facts,
          name.parent,
          (declaration) => `${world.fileOfSource(declaration.getSourceFile())}${ROW_JOIN}${declarationPath(declaration)}`,
        ),
      };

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

function typePlan(world: NativeWorld, { asked, scope, names: inScopeNames, facts }: PlanAsk): Planned {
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
  const [references = { found: [], unplaced: noneUnplaced() }] = world.batch([referenceSites(world, name, scope)]);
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
  const { sites, places } = keySites(found, world, inScopeNames);
  const plan: TargetPlan = {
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
    stringKeys: "not-a-member",
    ...coupledPart(world, facts, name),
  };
  return { plan, places };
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
  readonly root: string;
  readonly symbols: readonly string[];
  readonly types: readonly string[];
  readonly files: WalkScope;
  readonly inScope: readonly string[];
  readonly check: readonly string[] | null;
  /** A codemod dry run's edits to load into a throwaway snapshot (./edit-trial.ts); null runs no trial. */
  readonly trial: readonly DryRunEdit[] | null;
  /** A codemod's keyed dry run and the lane's reasons, reconciled against the plan (./reconcile.ts); null runs none. */
  readonly reconcile: ReconcileAsk | null;
  /** `--provenance`: the context lines on each side of a hit and how blame treats sweeps; null blames nothing. */
  readonly provenance: ({ readonly context: number } & BlameOptions) | null;
}

// The name a target's declaration path ends in: the word a text search looks for.
const lastName = (asked: string): string => asked.slice(Math.max(asked.lastIndexOf(TARGET_JOIN), asked.lastIndexOf(NAME_JOIN)) + 1);

// The second method over the literal search's own hits: each occurrence of the target's last name on a line no site
// holds. TypeScript keeps to the scope the sites keep to; any other file counts tree-wide, since a doc, a style or a config
// is where a text control finds what the checker cannot.
function textOnly(world: NativeWorld, search: LiteralSearch | null, plan: TargetPlan, scope: WalkScope): TextOnly | null {
  if (search === null) {
    return null;
  }
  const name = lastName(plan.asked);
  const sited = new Set(plan.sites.map(({ path, line }) => `${path}:${String(line)}`));
  const all = search.hits.get(name) ?? [];
  const typescript = (file: string): boolean => TYPESCRIPT_FILE.test(file);
  const hits = all.filter(({ at, file }) => !sited.has(at) && (!typescript(file) || inScope(scope, file)));
  const byExtension = new Map<string, Set<string>>();
  for (const { at, file } of hits.filter(({ file: path }) => !typescript(path))) {
    byExtension.getOrInsertComputed(extname(file) || NO_EXTENSION, () => new Set()).add(at);
  }
  return {
    receipt: {
      searched: search.files,
      matched: new Set(all.map(({ file }) => file)).size,
      ignored: search.ignored,
      args: [...GIT_GREP_FLAGS, ...WORD_GREP_FLAGS, `<word pattern of ${name}>`],
    },
    typescript: [...new Set(hits.filter(({ file }) => typescript(file)).map(({ at }) => at))],
    byExtension: Object.fromEntries([...byExtension].map(([extension, lines]) => [extension, [...lines]])),
    kinds: tally(
      HIT_KIND_ORDER,
      hits.map(({ kind }) => kind),
    ),
    hits: hits.map(({ at, kind, file, offset, graph }) => ({ at, kind, fileType: fileType(file), scope: hitScope(world, { file, offset, graph }) })),
  };
}

// A held file's hit's enclosing symbol path; null for a file the program does not hold.
function hitScope(world: NativeWorld, hit: { readonly file: string; readonly offset: number | null; readonly graph: boolean }): string | null {
  const source = hit.graph && hit.offset !== null ? world.source(hit.file) : undefined;
  return source === undefined || hit.offset === null ? null : enclosingNames(getTokenAtPosition(source, hit.offset));
}

// The run's own positive control: a target declared in scope must find its own declaration among its sites.
function controlOf(plan: TargetPlan, scope: WalkScope): TargetControl {
  if (!inScope(scope, plan.rowKey.slice(0, plan.rowKey.indexOf(ROW_JOIN)))) {
    return "out-of-scope";
  }
  return plan.sites.some(({ kind, rowKey }) => kind === "declaration" && rowKey === plan.rowKey) ? "declaration-found" : "declaration-missing";
}

// The site plan of every asked symbol and type over the session's merged program, the edit trial when asked, and with a
// built graph's `facts`, each target's coupled declarations.
function sitesPass(world: NativeWorld, ask: SitesAsk, facts: GraphFacts | null = null): SitesReport {
  const symbols = ask.symbols.map((asked) => ({ asked, target: targetName(world, asked) }));
  // One literal search over every name a target is searched by: its last name, and a member target's own text.
  const names = [...new Set([...symbols.flatMap(({ target }) => memberText(target.name) ?? []), ...[...ask.symbols, ...ask.types].map(lastName)])];
  const searched = names.length === 0 ? null : searchLiterals(ask.root, world, names);
  const search = (): LiteralSearch | null => searched;
  const asking = (asked: string): PlanAsk => ({ search, asked, scope: ask.files, names: ask.inScope, facts });
  // the searches run before the batch: a search asks the checker in batches of its own
  const searches = symbols.map(({ target }) => memberSearch(search, target.name));
  const walks = world.batch(symbols.map(({ target }, at) => symbolWalk(world, target.name, searches[at] ?? null, ask.files)));
  const planned = [
    ...walks.flatMap((walk, at) => {
      const symbol = symbols[at];
      return symbol === undefined ? [] : [symbolPlan(world, asking(symbol.asked), symbol.target, walk)];
    }),
    ...ask.types.map((asked) => typePlan(world, asking(asked))),
  ];
  const targets = planned.map(({ plan }) => ({
    ...plan,
    textOnly: textOnly(world, searched, plan, ask.files),
    control: controlOf(plan, ask.files),
  }));
  return {
    keyRule: KEY_RULE,
    kinds: REFERENCE_KINDS,
    scope: ask.files,
    targets,
    worldsApart: programsApart(world.worldConfigs),
    check: ask.check === null ? null : checkOf(targets, ask.check),
    trial:
      ask.trial === null
        ? null
        : editTrial(world, { root: ask.root, edits: ask.trial, planned: planned.flatMap(({ places }) => places), scopeOf: enclosingNames }),
    coupledLeftOut: facts === null ? null : COUPLED_LEFT_OUT,
    reconcile: ask.reconcile === null ? null : reconcileOf(targets, ask.reconcile),
    blame: null,
    limits: SITE_LIMITS,
  };
}

// The enclosing names of a site's key: what sits between its path and its trailing `#<kind>#<ordinal>`.
const scopeOfKey = ({ key, path, kind }: PlannedSite): string => key.slice(path.length + KEY_JOIN.length, key.lastIndexOf(`${KEY_JOIN}${kind}${KEY_JOIN}`));

// The report with `--provenance` filled in: each site's and text-only hit's origin, scope and context window, and the
// reconcile again, so each one-sided key shows its origin. Blame runs only when the ask names provenance.
async function withProvenance(world: NativeWorld, report: SitesReport, ask: SitesAsk): Promise<SitesReport> {
  if (ask.provenance === null) {
    return report;
  }
  const { context, ...options } = ask.provenance;
  const began = performance.now();
  const asked = report.targets.flatMap(({ sites, textOnly: text }) => [
    ...sites.map(({ path, line }) => ({ file: path, line })),
    ...(text?.hits ?? []).map(({ at }) => placeOfLine(at)),
  ]);
  const { origins, files, untracked, sweeps } = await originsOf(ask.root, asked, options);
  const texts = new FileTexts(ask.root, (file) => world.source(file)?.text);
  const provenance = (file: string, line: number, scope: string | null): Provenance => ({
    origin: origins.get(`${file}:${String(line)}`) ?? null,
    scope,
    context: windowOf(texts.textOf(file), line, context),
  });
  const targets = report.targets.map((plan) => ({
    ...plan,
    sites: plan.sites.map((site) => ({
      ...site,
      provenance: provenance(site.path, site.line, scopeOfKey(site)),
    })),
    ...(plan.textOnly === null || plan.textOnly === undefined
      ? {}
      : {
          textOnly: {
            ...plan.textOnly,
            hits: plan.textOnly.hits.map((hit) => {
              const { file, line } = placeOfLine(hit.at);
              return { ...hit, provenance: provenance(file, line, hit.scope) };
            }),
          },
        }),
  }));
  return {
    ...report,
    targets,
    reconcile: ask.reconcile === null ? null : reconcileOf(targets, ask.reconcile),
    blame: { files, untracked, wallMs: performance.now() - began, sweeps },
  };
}

// A `path:line` as its file and line.
function placeOfLine(at: string): { readonly file: string; readonly line: number } {
  const split = at.lastIndexOf(ROW_JOIN);
  return { file: at.slice(0, split), line: Number(at.slice(split + 1)) };
}

/** Plan the sites of each asked symbol and type over the session's merged program (../questions/site-plan.ts); no graph is built. */
export function sitesGraph(root: string, ask: SitesAsk, log: GraphLog, options: WorldOptions = FRESH_BUILD): Promise<WithSession<SitesReport>> {
  return worldSession(
    root,
    log,
    options,
    async ({ world, time }) =>
      await withProvenance(
        world(),
        time("analyse", () => sitesPass(world(), ask)),
        ask,
      ),
  );
}

/** Build the graph, or read it from `options.from`, then plan the sites of each asked symbol and type with the
 *  declarations the graph ties each to (../engine/coupled.ts). The closure reads relations across the whole tree, so the build
 *  walks all of it. */
export function coupledSitesGraph(
  root: string,
  ask: SitesAsk,
  log: GraphLog,
  options: WorldOptions & Partial<Pick<GraphOptions, "from">> = FRESH_BUILD,
): Promise<WithSession<SitesReport>> {
  return session(root, log, { options: { ...FRESH_BUILD, ...options }, ...NO_SITES, hooks: DOM_BUILD }, ({ graph, world, time }) =>
    withProvenance(
      world(),
      time("analyse", () => sitesPass(world(), ask, graph.facts)),
      ask,
    ),
  );
}
