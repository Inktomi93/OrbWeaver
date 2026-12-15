// The DOM-hook pass: class names and data-* attributes link markup to sheets, selectors and tests with no symbol
// between them, so a sheet rule nothing writes, or a data-* hook nothing reads, is dead code no member bucket sees.
//
// - Sheets are read with css-tree: each class selector and each data-* attribute selector with its values. A data-*
//   name an at-rule prelude spells (`@custom-variant`) is a read, since the rule parse leaves preludes raw.
// - Every token of every product string is a class write, a superset that only adds writes; a static part a `${`
//   follows writes every class its last token heads.
// - A data-* write is a JSX attribute, a quoted or computed object key, a record's element assignment, `setAttribute`
//   or `toggleAttribute`, or a `dataset` assignment, in product code. A read is an attribute getter, `toggleAttribute`, `toHaveAttribute`, a
//   `dataset` read, a sheet selector, or a selector or Tailwind data variant a string spells. A read in tests or tooling
//   only annotates its row, as the graph's roles do (../../engine/state.ts header), except that a test's `getByTestId` or selector
//   reads a test id, since those hooks exist for tests, and that a snap read ({@link productReader}) counts as the product's,
//   as a ui-audit read does (UI_AUDIT_SOURCE, D357): both run page scripts in the real app.
// - A call is a site only when its method resolves to its declarer: an attribute method to the DOM library,
//   `toHaveAttribute` and `getByTestId` to a test runner's package, a model's `get` and `has` to a platform Map.
// - Script source a string holds runs in a page or a frame, so an attribute call or a `dataset` use it spells is a
//   site of the string's world (SCRIPT_CALL, SCRIPT_DATASET). A snap or ui-audit page script that substitutes a data-*
//   name, bare or through `JSON.stringify`, holds it only to use it in the page, so the substitution reads it. A page
//   script is a template whose text reaches the script argument of a driver's in-page call (IN_PAGE), or the script
//   parameter of a DevTools session's script command (CDP_SCRIPTS), in those worlds; any other template there runs in
//   Node, and its substitutions are asked nothing.
// - A template is asked for the names it selects only when its text reaches a sink that takes selector or CSS text
//   (SELECTOR_MEMBERS, SELECTOR_PROPERTIES, a playwright-core `selector` parameter, a page script, a `.css` file write,
//   CSS_READERS), never by how its text looks: a bracketed field path in a server error is no selector. One reach
//   carries every route a value takes to a sink (`ValueReach`), one graph shared by every sink.
// - A read by name of a house attribute model (ATTRIBUTE_MODELS) is an attribute read: snap's DOM snapshot and
//   ui-facts' parsed JSX element hold an element's attributes by name. The member's declaring file decides, so a
//   look-alike record is no model. A `MutationObserver`'s `attributeFilter` list, and a name compared with a mutation
//   record's `attributeName`, are reads: the observer exists to see that attribute change.
// - A computed key is an attribute claim only when its name resolves to a data-* name: most keys name no attribute. A
//   string in a key position (an object key, a destructured property, the left of `in`, an element access's key)
//   names a property, never a value a site could take.
// - A write whose name a wide part leaves open is listed unresolved; it writes every name its head starts once the head
//   holds a name part past the bare `data-` namespace, and none otherwise.
// - A name held away from its site is followed through the checker by ../../engine/held.ts: declarations, callers, call returns,
//   destructured places and the list methods that carry an element. A whole data-* string no site reaches, and a site
//   whose name no hop resolves, is listed as unresolved with its reason; a mention in a world whose reads count keeps
//   its name out of every bucket.
// - A write's value is read from its type alone, once per write and never followed: a literal or a literal union is
//   exactly its members, and a wide type is any value. A sheet's value selector is judged against those, so a value
//   that arrives as data is never called dead. A `data-testid` write's value is followed as a name is, since each test
//   id is judged one by one against the lookups that name it, and a held one joins the literal ones. The literals a
//   typed value itself spells (its branches, its logical operands, a name's initializer) are that write's values,
//   never unresolved mentions that would hide a dead row; an equal string elsewhere is still a mention.
// - A name a sealed library stamps is the library's (SEALED_NAME). A selector name an installed direct dependency's
//   own code writes is that library's hook (streamdown's `data-streamdown`): a whole string, a whole class token or a
//   `dataset` member in its JS, never a name inside a longer word. A
//   `data-slot` value, a class or an attribute the owner-CSS surface publishes is read by CSS the owner writes, a
//   reader outside the program, so it is judged as published; only `data-testid` values are judged one by one.
import { globSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { CssNode } from "@eslint/css-tree";
import { ident, parse, walk } from "@eslint/css-tree";
import type {
  BinaryExpression,
  BindingElement,
  CallExpression,
  ElementAccessExpression,
  Expression,
  JsxAttribute,
  JsxAttributes,
  NewExpression,
  Node,
  NoSubstitutionTemplateLiteral,
  ObjectLiteralExpression,
  PropertyAccessExpression,
  PropertyAssignment,
  ShorthandPropertyAssignment,
  StringLiteral,
  TemplateExpression,
} from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isExportDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isJsxAttribute,
  isJsxAttributes,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isMethodSignatureDeclaration,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTypeAliasDeclaration,
  isTypeNode,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import { kebab } from "../../../floor/shared-facts/kebab.ts";
import { SEALED_NAME } from "../../../floor/shared-facts/sealed-names.ts";
import { SPELLING_TEMPLATE_TAG_NAMES } from "../../../floor/shared-facts/template-tags.ts";
import { editorLineOf } from "../../../floor/typescript/editor-lines.ts";
import type { AskCost, Text, Texts } from "../../engine/held.ts";
import { HeldTexts } from "../../engine/held.ts";
import type { LibraryNames } from "../../engine/library-names.ts";
import { ATTRIBUTE_FILTER, DATASET, IN_PAGE, libraryNames, PLATFORM, PLAYWRIGHT, PLAYWRIGHT_CORE, RECORD_NAME } from "../../engine/library-names.ts";
import type { FunctionLike, NativeWorld, PlatformMember } from "../../engine/native.ts";
import { aliasTarget, isFunctionLike, nodeKey, platformMember, resolvedSymbol, returnsOf, sameNode } from "../../engine/native.ts";
import { allOf } from "../../engine/resolve.ts";
import { BARE_VARIANT_READ, DATA, NOT_SOURCE, SELECTOR_READ, SHEETS, VARIANT_READ } from "../../engine/selectors.ts";
import type { BuildHooks } from "../../engine/session.ts";
import { literalValues, productReader, testSource } from "../../engine/state.ts";
import type { LensVisitor, WalkRun } from "../../engine/walk.ts";
import { LensWalk } from "../../engine/walk.ts";
import { isProduction } from "../../engine/worlds.ts";
import { OWNER_CSS_SURFACE, STRING } from "../css/css.ts";
import { holds, meets, nameCount, selects } from "./patterns.ts";

/** The DOM-hook buckets, in report order. */
export const DOM_BUCKETS = [
  "css-class-unwritten",
  "css-class-owner-css-only",
  "css-attr-unwritten",
  "css-attr-value-unwritten",
  "dom-attr-unread",
  "dom-attr-owner-css-only",
  "dom-value-unread",
] as const;
export type DomBucket = (typeof DOM_BUCKETS)[number];

/** Which code a site sits in: the product, snap, ui-audit, its tests, or the other tooling. */
export const WORLDS = ["product", "snap", "audit", "tests", "tooling"] as const;
export type World = (typeof WORLDS)[number];

// D357: snap and ui-audit's page scripts drive the real app, so a hook only they read is used, as a dev-bridge global
// read is. Other tooling and the tests only annotate.
/** The worlds whose read of a data-* attribute counts; a test id counts its tests' reads too. */
const USES: ReadonlySet<World> = new Set<World>(["product", "snap", "audit"]);
/** The worlds whose strings are page scripts run in the app. */
const PAGE_SCRIPTS: ReadonlySet<World> = new Set<World>(["snap", "audit"]);
/** Where ui-audit lives: its page scripts read the app's DOM as snap's do. */
const UI_AUDIT_SOURCE = "tooling/src/ui-audit/";
/** The in-page calls whose script follows a selector: their script is the second argument, every other's the first. */
const SELECTOR_FIRST: ReadonlySet<string> = new Set(["$eval", "$$eval"]);
/** A DevTools protocol session: its `send` of a script command runs the parameter the command names in the page. */
const CDP = { session: "CDPSession", send: "send" } as const;
const ASSIGNMENTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);
const CDP_SCRIPTS: ReadonlyMap<string, string> = new Map([
  ["Runtime.evaluate", "expression"],
  ["Runtime.callFunctionOn", "functionDeclaration"],
]);
// The sinks that take selector or CSS text: a template whose text reaches one is read for the names it selects (the
// selector reach in `Hooks.#selectorSinks`). Each is named by its declaration, never by how a call spells it.
/** The DOM library's members that take selector or CSS text, by declaring interface, with the argument that does. */
const SELECTOR_MEMBERS: ReadonlyMap<string, number> = new Map([
  ["ParentNode.querySelector", 0],
  ["ParentNode.querySelectorAll", 0],
  ["Element.closest", 0],
  ["Element.matches", 0],
  ["Element.webkitMatchesSelector", 0],
  ["CSSStyleSheet.insertRule", 0],
  ["CSSStyleSheet.replace", 0],
  ["CSSStyleSheet.replaceSync", 0],
  ["CSSGroupingRule.insertRule", 0],
]);
/** The DOM library's properties whose assigned text is CSS or a document: a style's text, a frame's `srcdoc`. */
const SELECTOR_PROPERTIES: ReadonlySet<string> = new Set(["CSSStyleDeclaration.cssText", "HTMLIFrameElement.srcdoc"]);
/** Node's file writes, by module: the content is CSS when the path reaches a `.css` name. */
const FILE_WRITES: ReadonlySet<string> = new Set(["fs.writeFileSync", "fs.writeFile", "fs/promises.writeFile"]);
const CSS_FILE = ".css";
/** The parameter name playwright-core's declarations give every argument it reads as a selector. */
const PLAYWRIGHT_SELECTOR = "selector";
/** The house functions that read CSS or selector text, by their declaring file: the owner-CSS validator the theme
 *  verbs run, the owner-CSS hook scan and rewrite, the dead-CSS selector parse, and the frame documents. A frame
 *  document (the card frame's and the plugin frame's, built by one function, and the sandbox frame's floor that calls
 *  it) carries its markup and CSS, and sets the keys of its `attributes` member as attributes on its root, where the
 *  card's or plugin's own CSS, outside the program, reads them. */
const CSS_READERS: readonly { readonly file: string; readonly name: string; readonly argument: number; readonly attributes?: string }[] = [
  { file: "packages/kit/src/css-validate/index.ts", name: "validateThemeCss", argument: 0 },
  { file: "packages/client/src/owner-css/scan.ts", name: "scanHooks", argument: 0 },
  { file: "packages/client/src/owner-css/rewrite.ts", name: "rewriteRenamedHooks", argument: 0 },
  { file: "packages/kit/src/dead-css/index.ts", name: "classTokensInSelector", argument: 0 },
  { file: "packages/kit/src/card-frame/index.ts", name: "buildCardFrameDocument", argument: 0, attributes: "rootAttributes" },
  { file: "packages/ui/src/content/sandbox-frame/srcdoc.ts", name: "buildSrcDoc", argument: 0, attributes: "rootAttributes" },
];
// A page script spells a held name into its source as a JSON string literal.
const STRINGIFY = { holder: "JSON", method: "stringify" } as const;
const TEST_ID_USES: ReadonlySet<World> = new Set<World>([...USES, "tests"]);

/** A mention the checker cannot carry to an attribute site, at `file:line` in `world`. */
export interface Unresolved {
  readonly text: string;
  readonly at: string;
  readonly world: World;
  readonly why: string;
}

/** Each bucket's entries, the unresolved mentions, and what the pass read on the way. */
export interface DomReport {
  readonly buckets: { readonly [B in DomBucket]: readonly string[] };
  /** Each bucket entry's row key: the entry less the site it sits at and the readers it names, so the review ledger
   *  (tooling/src/unwired/ledger/ledger.ts) keeps its verdict across moved lines. */
  readonly rows: Readonly<Record<string, string>>;
  readonly unresolved: readonly Unresolved[];
  readonly counts: {
    readonly files: number;
    readonly sheets: number;
    readonly classSelectors: number;
    readonly attributeSelectors: number;
    readonly writtenNames: number;
    readonly readNames: number;
    readonly followed: number;
    /** The (node, position) answers the follow computed; its memo bounds them by the program, not by the routes. */
    readonly steps: number;
    /** The values the sink reach stepped from: one graph for every sink, so bounded by the program, not by the sinks. */
    readonly reached: number;
    readonly dependencyFiles: number;
  };
  /** Under a profiled run: what the held-name asks cost. */
  readonly held: HeldMeasures | null;
  /** Each `file:line` the held walk's per-node position bound answered wide at: a row read through one may be wider than
   *  the code holds. */
  readonly bounded: readonly string[];
}

const HTML = "packages/*/src/**/*.html";
const DEPENDENCIES = "packages/*/node_modules";
const DEPENDENCY_CODE = /\.[cm]?js$/u;
const NODE_MODULES = "node_modules";
const TEST_ID = "data-testid";
/** A whole string that is one data-* name. */
const DATA_NAME = /^data-[a-z][\w-]*[a-z0-9]$/u;
/** A plain `data-testid` value: one a lookup can spell. */
const TEST_ID_VALUE = /^[\w:-]+$/u;
/** An open selector a template ends inside: `[data-appearance-${key}]` reads every name that head starts. */
const OPEN_SELECTOR = /\[(data-[a-z][\w-]*-)$/u;
const HTML_ATTRIBUTE = /\s(data-[a-z][\w-]*[a-z0-9])(?:=(["'])(.*?)\2)?/gu;
const WRITERS: ReadonlySet<string> = new Set(["setAttribute", "toggleAttribute"]);
const READERS: ReadonlySet<string> = new Set(["getAttribute", "hasAttribute", "removeAttribute", "toggleAttribute", "toHaveAttribute"]);
const TEST_ID_LOOKUP = "getByTestId";
const ATTRIBUTE = "Attribute";
/** An attribute call or a `dataset` use spelled inside script source a string holds. A string is no program, so the
 *  checker has no declaration to resolve its calls by; the spelling is all there is to read. */
const SCRIPT_CALL = /\b(get|has|remove|toggle|set)Attribute\(\s*["'`](data-[a-z][\w-]*)/gu;
const SCRIPT_DATASET = /\.dataset\.([A-Za-z]\w*)(\s*=(?!=))?/gu;
/** The house models that hold an element's attributes by name, by the file that declares the member: snap's DOM
 *  snapshot and ui-facts' parsed JSX element. A read of one by name reads that attribute. */
const ATTRIBUTE_MODELS: readonly { readonly file: string; readonly member: string }[] = [
  { file: "tooling/src/snap/ops/appearance-invariant-dom.ts", member: "attributes" },
  { file: "tooling/src/eslint/ui-classes/source.ts", member: "attrs" },
];
const MODEL_MEMBERS: ReadonlySet<string> = new Set(ATTRIBUTE_MODELS.map(({ member }) => member));
const MODEL_LOOKUPS: ReadonlySet<string> = new Set(["get", "has"]);
// The platform's keyed collections, whose `get` and `has` a model lookup must resolve to.
const MODEL_COLLECTIONS: ReadonlySet<string> = new Set(["Map", "ReadonlyMap"]);
// The test-runner packages whose declarations of `toHaveAttribute` and `getByTestId` read a hook: Playwright's runner
// declares the matcher and its driver the locator.
const TEST_RUNNERS: ReadonlySet<string> = new Set([PLAYWRIGHT, PLAYWRIGHT_CORE]);
const ASSERTION_READER = "toHaveAttribute";
const EQUALITY: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);
/** React renders a valueless JSX attribute, and `true`, as the string "true". */
const PRESENT = "true";
/** Any value: one the checker holds only as a wide type. */
const ANY = "*";

// A data-* write or read site: its name, a fixed one or an expression to follow; a write's value likewise. A
// `dataset` site names the property, which maps to the attribute by kebab case.
interface Site {
  readonly at: string;
  readonly world: World;
  /** A computed object key: a claim only when its name resolves to a data-* name, since most keys are no attribute. */
  readonly key: boolean;
  readonly name: string | Expression;
  readonly dataset: boolean;
  readonly write: boolean;
  readonly read: boolean;
  readonly value: readonly string[] | Expression | null;
}

/** The held-name passes, each a phase the heartbeat names. */
export const HELD_PASSES = { names: "held-names", testIds: "held-test-ids", typed: "typed-values", filters: "held-filters" } as const;

/** The kinds of held-name ask: a selector template, a test-id lookup, a script's name, a site's name, and the value a
 *  `data-testid` write holds. */
export const ASK_KINDS = ["selector-template", "test-id-lookup", "script-name", "site-name", "test-id-value"] as const;
export type AskKind = (typeof ASK_KINDS)[number];

/** What the held-name asks cost under a measured world: by kind, the spread of steps per ask, the cuts, the answers the
 *  low-link test keeps for every ask or for one, the answers an ask read from an earlier one, and the costliest asks. */
export interface HeldMeasures {
  readonly byKind: Readonly<Record<AskKind, { readonly asks: number; readonly steps: number }>>;
  readonly spread: { readonly p50: number; readonly p90: number; readonly p99: number; readonly max: number };
  readonly cuts: number;
  readonly final: number;
  readonly partial: number;
  readonly memoHits: number;
  readonly finalAnswers: number;
  readonly top: readonly {
    readonly kind: AskKind;
    readonly at: string;
    readonly steps: number;
    readonly cuts: number;
    readonly final: number;
    readonly partial: number;
    readonly memoHits: number;
  }[];
}

const NO_COST: AskCost = { steps: 0, cuts: 0, final: 0, partial: 0, memoHits: 0, set: 0, rounds: 0 };
const TOP_ASKS = 40;
const HALF = 0.5;
const P90 = 0.9;
const P99 = 0.99;
const quantile = (ascending: readonly number[], share: number): number => ascending[Math.max(0, Math.ceil(share * ascending.length) - 1)] ?? 0;

// The checker's answer for each followed expression.
type Answers = ReadonlyMap<Expression, Texts>;

interface Selectors {
  readonly classes: Map<string, string>;
  readonly attributes: Map<string, { readonly sheet: string; readonly values: Set<string> }>;
  readonly reads: Set<string>;
}

/** Every class and data-* hook of the tree with no partner, from what the hook walk kept. */
export function domPass(world: NativeWorld, { sheets, selectors, hooks }: CollectedHooks): DomReport {
  return judge(world.root, selectors, hooks, { files: world.files.length, sheets: sheets.length });
}

// Whether a reader whose read counts reads a data-* attribute by name: a sheet selector, a selector or Tailwind variant
// a product or snap string spells, an attribute call, a `dataset` read or an observer filter there, or for a test id a
// test's lookup too. The member graph credits a written data-* member through it (../../engine/analyse.ts
// `memberBucket`).
function attributeReads({ hooks }: CollectedHooks): (name: string) => boolean {
  return (name) => {
    const uses = name === TEST_ID ? TEST_ID_USES : USES;
    return [...readersOf(hooks, name)].some((reader) => uses.has(reader));
  };
}

/** Every sheet's selectors and every hook site the program's source and the pages hold, each held name followed. */
export interface CollectedHooks {
  readonly sheets: readonly string[];
  readonly selectors: Selectors;
  readonly hooks: Hooks;
}

/** The hook sites of every program file, kept on the one walk of the merged program; the sheets and pages are read, and
 *  the held names followed, once the walk is done. */
export const DOM_WALK = new LensWalk((world, run): LensVisitor<CollectedHooks> => {
  const hooks = new Hooks(world, run);
  return { enter: (file) => hooks.fileVisit(file), done: () => settleHooks(world.root, hooks) };
});

/** What every graph build rides: the DOM hook walk, whose data-* reads the build counts whether or not the dom scan is
 *  asked. */
export const DOM_BUILD: BuildHooks = { walk: DOM_WALK, attributes: (run) => attributeReads(DOM_WALK.read(run)) };

// The sheets and pages read, and every name a walked hook holds followed.
function settleHooks(root: string, hooks: Hooks): CollectedHooks {
  const sheets = globSync(SHEETS, { cwd: root, exclude: NOT_SOURCE });
  const selectors = readSheets(root, sheets);
  for (const file of globSync(HTML, { cwd: root, exclude: NOT_SOURCE })) {
    hooks.readHtml(file, readFileSync(join(root, file), "utf8"));
  }
  hooks.resolve();
  for (const name of selectors.reads) {
    hooks.read(name, undefined, "product");
  }
  return { sheets, selectors, hooks };
}

function readSheets(root: string, sheets: readonly string[]): Selectors {
  const out: Selectors = { classes: new Map(), attributes: new Map(), reads: new Set() };
  for (const sheet of sheets) {
    const text = readFileSync(join(root, sheet), "utf8");
    walk(parse(text, { parseAtrulePrelude: false, parseValue: false }), {
      enter(node): void {
        selectorOf(out, sheet, node);
      },
    });
    for (const match of text.matchAll(SELECTOR_READ)) {
      out.reads.add(match[1] ?? "");
    }
  }
  return out;
}

function selectorOf(out: Selectors, sheet: string, node: CssNode): void {
  if (node.type === "ClassSelector") {
    const name = ident.decode(node.name);
    out.classes.getOrInsert(name, sheet);
    return;
  }
  if (node.type !== "AttributeSelector" || !node.name.name.startsWith(DATA)) {
    return;
  }
  const entry = out.attributes.get(node.name.name) ?? { sheet, values: new Set<string>() };
  if (node.value !== null) {
    entry.values.add(node.value.type === "String" ? node.value.value : node.value.name);
  }
  out.attributes.set(node.name.name, entry);
}

// Every hook site and string the walk meets, then the checker's answer for each held name.
class Hooks {
  readonly tokens = new Set<string>();
  readonly classHeads = new Set<string>();
  readonly writes = new Map<string, { readonly at: string; readonly values: Set<string> }>();
  readonly writeHeads = new Set<string>();
  /** Writes and reads of a template of finite lists, and the selector templates that spell one. */
  readonly writePatterns: { readonly pattern: Text; readonly at: string }[] = [];
  readonly readPatterns: { readonly pattern: Text; readonly world: World }[] = [];
  readonly selectorPatterns: { readonly pattern: Text; readonly world: World }[] = [];
  readonly testIdPatterns: { readonly pattern: Text; readonly world: World }[] = [];
  /** Each read name, and each name head a template leaves open, with the worlds that read it. */
  readonly reads = new Map<string, Set<World>>();
  readonly readHeads = new Map<string, Set<World>>();
  readonly valueReads = new Map<string, Map<string, Set<World>>>();
  /** Plain `data-testid` values a product file writes, with the first site. */
  readonly testIds = new Map<string, string>();
  readonly unresolved: Unresolved[] = [];
  #followed = 0;
  #measures: HeldMeasures | null = null;
  readonly #world: NativeWorld;
  readonly #names: LibraryNames;
  readonly #sites: Site[] = [];
  readonly #selectorTemplates: { readonly node: Expression; readonly world: World; readonly at: string }[] = [];
  readonly #selectorKeys = new Set<string>();
  /** Reads of a house attribute model by name, kept once the member's declaration proves it is the model's. */
  readonly #modelReads: { readonly member: PropertyAccessExpression; readonly name: Expression; readonly at: string; readonly world: World }[] = [];
  /** The lists a `MutationObserver` filter names: each is an attribute the observer reads. */
  readonly #filterReads: { readonly node: Node; readonly at: string; readonly world: World }[] = [];
  readonly #testIdLookups: { readonly node: Expression; readonly world: World }[] = [];
  /** A page script's substitutions: the names it holds to use in the page. */
  readonly #scriptNames: { readonly node: Expression; readonly world: World }[] = [];
  /** Calls and assignments that may hand selector or CSS text to a sink, kept until the checker names their member. */
  readonly #sinkCandidates: { readonly node: CallExpression | BinaryExpression; readonly world: World }[] = [];
  /** The script argument of each driver call that runs it in the page, in a world whose page scripts read. */
  readonly #pageScripts: { readonly node: Expression; readonly world: World }[] = [];
  /** A `send` with a command and its parameters, kept until the checker proves its method is the driver's DevTools
   *  session's and its command a script command. */
  readonly #cdpScripts: { readonly method: Node; readonly command: Expression; readonly params: Expression; readonly world: World }[] = [];
  /** Calls spelled like an attribute method, a test id lookup or a model lookup, kept until the checker proves the
   *  declaration their method resolves to: the DOM's own, a test runner's, or a platform collection's. */
  readonly #calls: PendingCall[] = [];
  /** Every whole data-* string in a value position, and every string equal to a plain test id candidate. */
  readonly #whole: { readonly node: StringLiteral | NoSubstitutionTemplateLiteral; readonly at: string; readonly world: World }[] = [];

  readonly #held: HeldTexts;
  readonly #reach: ValueReach;
  readonly #run: WalkRun;

  constructor(world: NativeWorld, run: WalkRun) {
    this.#world = world;
    this.#run = run;
    this.#names = libraryNames(world);
    this.#held = new HeldTexts(world, { warn: (line): void => run.warned(line), order: run.askOrder });
    this.#reach = new ValueReach(world);
    world.gauges.set(REACH_GAUGES.levels, () => this.#reach.progress.levels);
    world.gauges.set(REACH_GAUGES.values, () => this.#reach.progress.values);
    run.noted("held most at", () => this.#held.mostAt);
    run.noted("held bounded at", () => this.#held.boundedAt.join(",") || "none");
  }

  get followed(): number {
    return this.#followed;
  }

  get steps(): number {
    return this.#held.steps;
  }

  get reached(): number {
    return this.#reach.progress.values;
  }

  get bounded(): readonly string[] {
    return this.#held.boundedAt;
  }

  /** Under a measured world: what the held-name asks cost, by kind, from the last {@link Hooks.resolve}. */
  get measures(): HeldMeasures | null {
    return this.#measures;
  }

  /** The callback for every node below `file`'s root. A type, an interface, a type alias and an import or export
   *  declaration hold no hook, so nothing inside one is read. */
  fileVisit(file: string): (node: Node) => void {
    let world: World = "tooling";
    if (isProduction(file)) {
      world = "product";
    } else if (productReader(file)) {
      world = "snap";
    } else if (file.startsWith(UI_AUDIT_SOURCE)) {
      world = "audit";
    } else if (testSource(file)) {
      world = "tests";
    }
    // the walk hands every node over, parents first, so a skipped node's descendants are the nodes inside its span
    let skipped: Node | null = null;
    return (node): void => {
      if (skipped !== null && node.pos >= skipped.pos && node.end <= skipped.end) {
        return;
      }
      if (isTypeNode(node) || isInterfaceDeclaration(node) || isTypeAliasDeclaration(node) || isImportDeclaration(node) || isExportDeclaration(node)) {
        skipped = node;
        return;
      }
      this.#node(node, file, world);
    };
  }

  readHtml(file: string, text: string): void {
    for (const match of text.matchAll(STRING)) {
      this.#classTokens(match[1] ?? match[2] ?? match[3] ?? "", false);
    }
    for (const match of text.matchAll(HTML_ATTRIBUTE)) {
      this.#write(match[1] ?? "", file, [match[3] ?? ""]);
    }
  }

  #node(node: Node, file: string, world: World): void {
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      this.#string(node, file, world);
    } else if (isTemplateExpression(node)) {
      this.#templateParts(node, file, world);
    } else if (isJsxAttribute(node)) {
      const name = attributeName(node);
      if (world === "product" && name.startsWith(DATA)) {
        this.#jsxWrite(name, node.initializer, file, node);
      }
    } else if (isPropertyAssignment(node) || isShorthandPropertyAssignment(node) || isBinaryExpression(node)) {
      this.#operand(node, file, world);
    } else if (isCallExpression(node)) {
      this.#call(node, file, world);
    } else {
      this.#access(node, file, world);
    }
  }

  // A template's static parts are strings of their own; one that spells a selector or a data-* name is followed too.
  #templateParts(node: TemplateExpression, file: string, world: World): void {
    const at = atOf(file, node);
    const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
    for (const [index, part] of parts.entries()) {
      const open = index < parts.length - 1;
      if (world === "product") {
        this.#classTokens(part, open);
      }
      this.#stringText({ text: part, open }, world, at);
    }
  }

  #access(node: Node, file: string, world: World): void {
    if (isPropertyAccessExpression(node) && isDataset(node.expression, this.#names)) {
      this.#dataset(node, kebab(node.name.text), file, world);
    } else if (isElementAccessExpression(node) && isDataset(node.expression, this.#names)) {
      this.#dataset(node, node.argumentExpression, file, world);
    } else if (isElementAccessExpression(node) && isModelMember(node.expression)) {
      this.#modelReads.push({ member: node.expression, name: node.argumentExpression, at: atOf(file, node), world });
    } else if (isElementAccessExpression(node) && world === "product") {
      this.#recordWrite(node, file);
    }
  }

  // `attrs[key] = value`: a record of attributes the code builds, then spreads onto an element, as an object literal's
  // key writes one. A claim only when the key resolves to a data-* name.
  #recordWrite(node: ElementAccessExpression, file: string): void {
    const value = assignedValue(node);
    if (value !== undefined) {
      this.#sites.push({ at: atOf(file, node), world: "product", key: true, name: node.argumentExpression, dataset: false, write: true, read: false, value });
    }
  }

  #string(node: StringLiteral | NoSubstitutionTemplateLiteral, file: string, world: World): void {
    if (isKey(node)) {
      return;
    }
    if (world === "product") {
      this.#classTokens(node.text, false);
    }
    const at = atOf(file, node);
    this.#stringText({ text: node.text, open: false }, world, at);
    if (DATA_NAME.test(node.text) || TEST_ID_VALUE.test(node.text)) {
      this.#whole.push({ node, at, world });
    }
  }

  // A JSX data-* attribute: a valueless one renders "true", a string its text, an expression what it can hold.
  #jsxWrite(name: string, initializer: Node | undefined, file: string, node: Node): void {
    const at = atOf(file, node);
    if (initializer === undefined) {
      this.#write(name, at, [PRESENT]);
    } else if (isStringLiteral(initializer)) {
      this.#write(name, at, [initializer.text]);
      if (name === TEST_ID && !this.testIds.has(initializer.text)) {
        this.testIds.set(initializer.text, at);
      }
    } else if (isJsxExpression(initializer) && initializer.expression !== undefined) {
      this.#sites.push({ at, world: "product", key: false, name, dataset: false, write: true, read: false, value: initializer.expression });
    }
  }

  // An object key that names a data-* attribute: quoted (`{ "data-x": v }`) or computed (`{ [ATTR]: v }`).
  #key(key: Node, initializer: Expression, file: string): void {
    if (isStringLiteral(key) && key.text.startsWith(DATA)) {
      this.#sites.push({ at: atOf(file, key), world: "product", key: false, name: key.text, dataset: false, write: true, read: false, value: initializer });
      if (key.text === TEST_ID && isStringLiteral(initializer) && !this.testIds.has(initializer.text)) {
        this.testIds.set(initializer.text, atOf(file, key));
      }
    } else if (isComputedPropertyName(key)) {
      this.#sites.push({
        at: atOf(file, key),
        world: "product",
        key: true,
        name: key.expression,
        dataset: false,
        write: true,
        read: false,
        value: initializer,
      });
    }
  }

  // An attribute call in any world is followed, so the names it reaches are reached; only the product's writes count.
  // An object key, an observer's filter, or a mutation record's `attributeName` compared with a name: the observer
  // watches that name change.
  #operand(node: PropertyAssignment | ShorthandPropertyAssignment | BinaryExpression, file: string, world: World): void {
    if (isBinaryExpression(node)) {
      this.#sinkCandidate(node, world);
      const named = isRecordName(node.left, this.#names) ? node.right : node.left;
      if (EQUALITY.has(node.operatorToken.kind) && (isRecordName(node.left, this.#names) || isRecordName(node.right, this.#names))) {
        this.#sites.push({ at: atOf(file, node), world, key: false, name: named, dataset: false, write: false, read: true, value: null });
      }
    } else if (isIdentifier(node.name) && node.name.text === ATTRIBUTE_FILTER && this.#names.declaredBy(node.name, PLATFORM)) {
      this.#filterReads.push({ node: isPropertyAssignment(node) ? node.initializer : node, at: atOf(file, node), world });
    } else if (isPropertyAssignment(node) && world === "product") {
      this.#key(node.name, node.initializer, file);
    }
  }

  #call(node: CallExpression, file: string, world: World): void {
    const callee = node.expression;
    const method = calleeName(callee);
    const [name, value] = node.arguments;
    if (method === null || name === undefined) {
      return;
    }
    const at = atOf(file, node);
    const methodName = isPropertyAccessExpression(callee) ? callee.name : callee;
    if (this.#pageScript(node, world)) {
      return;
    }
    this.#sinkCandidate(node, world);
    if (method === TEST_ID_LOOKUP) {
      this.#calls.push({
        method: methodName,
        declarer: "runner",
        site: (): void => {
          this.read(TEST_ID, undefined, world);
          this.#testIdLookups.push({ node: name, world });
        },
      });
      return;
    }
    if (MODEL_LOOKUPS.has(method) && isPropertyAccessExpression(callee) && isModelMember(callee.expression)) {
      const member = callee.expression;
      this.#calls.push({ method: methodName, declarer: "collection", site: (): void => void this.#modelReads.push({ member, name, at, world }) });
      return;
    }
    if (WRITERS.has(method) || READERS.has(method)) {
      const written = method === "toggleAttribute" ? [""] : (value ?? null);
      const site: Site = {
        at,
        world,
        key: false,
        name,
        dataset: false,
        write: world === "product" && WRITERS.has(method),
        read: READERS.has(method),
        value: written,
      };
      this.#calls.push({ method: methodName, declarer: method === ASSERTION_READER ? "runner" : "dom", site: (): void => void this.#sites.push(site) });
    }
  }

  // A call handing text, or a property assignment, that may reach a selector or CSS sink: the checker names its member
  // before the asks run.
  #sinkCandidate(node: CallExpression | BinaryExpression, world: World): void {
    const hands = isCallExpression(node)
      ? node.arguments.some(holdsText)
      : node.operatorToken.kind === SyntaxKind.EqualsToken && isPropertyAccessExpression(node.left) && holdsText(node.right);
    if (hands) {
      this.#sinkCandidates.push({ node, world });
    }
  }

  // A driver call that runs a script in the page, kept with its script argument. A page is a sink only when its method
  // is playwright-core's: a page typed by its shape (snap's text-size reader) is not one, and no template sits behind
  // the one such call, so nothing it runs is lost.
  #pageScript({ expression: callee, arguments: [first, second] }: CallExpression, world: World): boolean {
    if (!(PAGE_SCRIPTS.has(world) && isPropertyAccessExpression(callee))) {
      return false;
    }
    if (callee.name.text === CDP.send && first !== undefined && second !== undefined) {
      this.#cdpScripts.push({ method: callee.name, command: first, params: second, world });
      return true;
    }
    if (!(IN_PAGE.has(callee.name.text) && this.#names.declaredBy(callee.name, PLAYWRIGHT_CORE))) {
      return false;
    }
    const script = SELECTOR_FIRST.has(callee.name.text) ? second : first;
    if (script !== undefined) {
      this.#pageScripts.push({ node: script, world });
    }
    return true;
  }

  // Each pending call whose method resolves to the declarer it needs becomes its site.
  #provenCalls(): void {
    const world = this.#world;
    const proven = world.batch(this.#calls.map(({ method, declarer }) => declaredByDeclarer(world, method, declarer)));
    for (const [at, call] of this.#calls.entries()) {
      if (proven[at] === true) {
        call.site();
      }
    }
  }

  // `el.dataset.fooBar` or `el.dataset[key]`: an assignment's target writes, any other use reads.
  #dataset(node: Expression, name: string | Expression, file: string, world: World): void {
    const assigned = assignedValue(node);
    const at = atOf(file, node);
    const attribute = typeof name === "string" ? `${DATA}${name}` : name;
    const dataset = typeof name !== "string";
    if (assigned !== undefined) {
      this.#sites.push({ at, world, key: false, name: attribute, dataset, write: world === "product", read: false, value: assigned });
      return;
    }
    this.#sites.push({ at, world, key: false, name: attribute, dataset, write: false, read: true, value: null });
  }

  #write(name: string, at: string, values: readonly string[]): void {
    const entry = this.writes.get(name) ?? { at, values: new Set<string>() };
    for (const value of values) {
      entry.values.add(value);
    }
    this.writes.set(name, entry);
  }

  #classTokens(text: string, open: boolean): void {
    const tokens = text.split(/\s+/u);
    for (const [index, token] of tokens.entries()) {
      if (token === "") {
        continue;
      }
      if (open && index === tokens.length - 1) {
        this.classHeads.add(token);
        continue;
      }
      this.tokens.add(token);
      this.tokens.add(token.slice(token.lastIndexOf(":") + 1).replace(/^!/u, ""));
    }
  }

  #stringText({ text, open }: Text, world: World, at: string): void {
    for (const match of text.matchAll(SELECTOR_READ)) {
      this.read(match[1] ?? "", match[2], world);
    }
    for (const match of text.matchAll(VARIANT_READ)) {
      this.read(`${DATA}${match[1] ?? ""}`, match[2], world);
    }
    for (const match of text.matchAll(BARE_VARIANT_READ)) {
      this.read(`${DATA}${match[1] ?? ""}`, undefined, world);
    }
    const head = open ? OPEN_SELECTOR.exec(text)?.[1] : undefined;
    if (head !== undefined) {
      addWorld(this.readHeads, head, world);
    }
    this.#scriptText(text, world, at);
  }

  // Script source a string holds, run in a page or a frame: its attribute calls and `dataset` uses are sites too.
  #scriptText(text: string, world: World, at: string): void {
    for (const match of text.matchAll(SCRIPT_CALL)) {
      const method = `${match[1] ?? ""}${ATTRIBUTE}`;
      const name = match[2] ?? "";
      if (world === "product" && WRITERS.has(method)) {
        this.#write(name, at, [ANY]);
      }
      if (READERS.has(method)) {
        this.read(name, undefined, world);
      }
    }
    for (const match of text.matchAll(SCRIPT_DATASET)) {
      const name = `${DATA}${kebab(match[1] ?? "")}`;
      if (match[2] === undefined) {
        this.read(name, undefined, world);
      } else if (world === "product") {
        this.#write(name, at, [ANY]);
      }
    }
  }

  /** A read of `name`, and of its `value` when the read spells one, by `world`. */
  read(name: string, value: string | undefined, world: World): void {
    addWorld(this.reads, name, world);
    if (value !== undefined) {
      const values = this.valueReads.get(name) ?? new Map<string, Set<World>>();
      addWorld(values, value, world);
      this.valueReads.set(name, values);
    }
  }

  /** Follow every held name, and every test id a write holds, through the checker; read every other write's value from
   *  its type; then list what no site reaches. */
  resolve(): void {
    const world = this.#world;
    this.#provenCalls();
    this.#modelSites();
    this.#scriptSubstitutions();
    this.#selectorSinks();
    const asks: Expression[] = [
      ...this.#selectorTemplates.map(({ node }) => node),
      ...this.#testIdLookups.map(({ node }) => node),
      ...this.#scriptNames.map(({ node }) => node),
      ...this.#sites.flatMap((site) => (typeof site.name === "string" ? [] : [site.name])),
    ];
    const answers = this.#run.watched(HELD_PASSES.names, () => this.#held.textsOf(asks));
    const textsOf = new Map<Expression, Texts>(asks.map((node, at) => [node, answers[at] ?? null]));
    const values = this.#sites.flatMap((site) => (isExpression(site.value) ? [{ value: site.value, testId: site.write && namesTestId(site, textsOf) }] : []));
    const held = values.filter(({ testId }) => testId).map(({ value }) => value);
    const typed = values.filter(({ testId }) => !testId).map(({ value }) => value);
    const heldValues = this.#run.watched(HELD_PASSES.testIds, () => this.#held.textsOf(held));
    for (const [at, node] of held.entries()) {
      textsOf.set(node, heldValues[at] ?? null);
    }
    this.#readTyped(typed, textsOf);
    this.#followed = asks.length + held.length;
    if (world.timed) {
      this.#measures = this.#measured(new Set(held));
    }
    for (const { node, world: reader, at } of this.#selectorTemplates) {
      for (const text of textsOf.get(node) ?? []) {
        if (text.parts === undefined) {
          this.#stringText(text, reader, at);
        } else {
          this.selectorPatterns.push({ pattern: text, world: reader });
        }
      }
    }
    this.#testIdSites(textsOf);
    this.#scriptNameReads(textsOf);
    this.#filterSites();
    for (const site of this.#sites) {
      this.#site(site, textsOf);
    }
    this.#unreached();
  }

  // Each typed write's values from its type, the literals its own value spells marked reached.
  #readTyped(typed: readonly Expression[], textsOf: Map<Expression, Texts>): void {
    const world = this.#world;
    const values = world.batch(typed.map((node) => typedTexts(world, node)));
    this.#run.watched(HELD_PASSES.typed, () => world.batch(typed.map((node) => this.#held.reachValue(node))));
    for (const [at, node] of typed.entries()) {
      textsOf.set(node, values[at] ?? null);
    }
  }

  // What each kind of ask cost; `heldValues` are the test ids a write holds, followed as names are.
  #measured(heldValues: ReadonlySet<Expression>): HeldMeasures {
    const kinds: { readonly kind: AskKind; readonly node: Expression; readonly at: string }[] = [
      ...this.#selectorTemplates.map(({ node, at }) => ({ kind: "selector-template" as const, node, at })),
      ...this.#testIdLookups.map(({ node }) => ({ kind: "test-id-lookup" as const, node, at: this.#place(node) })),
      ...this.#scriptNames.map(({ node }) => ({ kind: "script-name" as const, node, at: this.#place(node) })),
      ...this.#sites.flatMap((site) => [
        ...(typeof site.name === "string" ? [] : [{ kind: "site-name" as const, node: site.name, at: site.at }]),
        ...(isExpression(site.value) && heldValues.has(site.value) ? [{ kind: "test-id-value" as const, node: site.value, at: site.at }] : []),
      ]),
    ];
    const costed = kinds.map((ask) => ({ ...ask, cost: this.#held.costOf(ask.node) ?? NO_COST }));
    const byKind = Object.fromEntries(
      ASK_KINDS.map((kind) => {
        const of = costed.filter((ask) => ask.kind === kind);
        return [kind, { asks: of.length, steps: of.reduce((sum, { cost }) => sum + cost.steps, 0) }];
      }),
    ) as Record<AskKind, { readonly asks: number; readonly steps: number }>;
    const steps = costed.map(({ cost }) => cost.steps).toSorted((a, b) => a - b);
    const total = (field: keyof AskCost): number => costed.reduce((sum, { cost }) => sum + cost[field], 0);
    return {
      byKind,
      spread: { p50: quantile(steps, HALF), p90: quantile(steps, P90), p99: quantile(steps, P99), max: steps.at(-1) ?? 0 },
      cuts: total("cuts"),
      final: total("final"),
      partial: total("partial"),
      memoHits: total("memoHits"),
      finalAnswers: this.#held.finalAnswers,
      top: costed
        .toSorted((a, b) => b.cost.steps - a.cost.steps)
        .slice(0, TOP_ASKS)
        .map(({ kind, at, cost }) => ({ kind, at, ...cost })),
    };
  }

  // Where a node sits, as a site names its place.
  #place(node: Node): string {
    const { file, position } = this.#world.siteOf(node);
    const source = node.getSourceFile();
    return `${file}:${String(source.getLineAndCharacterOfPosition(position).line + 1)}`;
  }

  // A site whose name stays wide is listed when it claims an attribute: a computed key claims one only by resolving to
  // a data-* name, and a write outside the product claims none.
  // A read of a house attribute model by name is a site once its member is the model's own.
  #modelSites(): void {
    const homes = this.#world.batch(this.#modelReads.map(({ member }) => this.#declaredIn(member)));
    for (const [index, { member, name, at, world: reader }] of this.#modelReads.entries()) {
      if (ATTRIBUTE_MODELS.some((model) => model.member === member.name.text && (homes[index] ?? []).includes(model.file))) {
        this.#sites.push({ at, world: reader, key: false, name, dataset: false, write: false, read: true, value: null });
      }
    }
  }

  // Each substitution of a template whose text a page script reaches, read by the world whose driver runs the script.
  #scriptSubstitutions(): void {
    const world = this.#world;
    const parameters = world.batch(this.#cdpScripts.map(({ method, command }) => cdpScript(world, method, command)));
    const scripts = [
      ...this.#pageScripts.map(({ node, world: reader }) => ({ node, path: [], world: reader })),
      ...this.#cdpScripts.flatMap(({ params, world: reader }, at) => {
        const parameter = parameters[at] ?? null;
        return parameter === null ? [] : [{ node: params, path: [parameter], world: reader }];
      }),
    ];
    world.batch([this.#reach.grow(scripts)]);
    for (const [reader, from] of Map.groupBy(scripts, (script) => script.world)) {
      for (const template of this.#reach.values(from).templates) {
        this.#selectorTemplate(template, reader);
        for (const { expression } of template.templateSpans) {
          this.#scriptNames.push({ node: unstringified(expression), world: reader });
        }
      }
    }
  }

  // Each template whose text reaches a selector or CSS sink, asked for the names it selects by the sink's world.
  #selectorSinks(): void {
    const world = this.#world;
    const found = world.batch(this.#sinkCandidates.map(({ node }) => (isCallExpression(node) ? sinkArguments(world, node) : assignedSink(world, node))));
    const offered = this.#sinkCandidates.flatMap(({ world: reader }, at) => (found[at] ?? []).map((argument) => ({ ...argument, world: reader })));
    // a file write is a sink only once its path reaches a `.css` name
    const paths = offered.flatMap(({ cssPath }) => (cssPath === undefined ? [] : [cssPath]));
    world.batch([this.#reach.grow(paths)]);
    const toCss = this.#reach.reaching(paths, (text) => text.endsWith(CSS_FILE));
    const cssPaths = new Set(paths.filter((_, at) => toCss[at] === true));
    const handed = offered.filter(({ cssPath }) => cssPath === undefined || cssPaths.has(cssPath));
    world.batch([this.#reach.grow(handed)]);
    for (const from of Map.groupBy(handed, ({ world: reader, keys }) => `${reader}|${String(keys)}`).values()) {
      const [first] = from;
      if (first === undefined) {
        continue;
      }
      const reached = this.#reach.values(from);
      for (const template of first.keys ? [] : reached.templates) {
        this.#selectorTemplate(template, first.world);
      }
      for (const object of first.keys ? reached.objects : []) {
        this.#handedNames(object, first.world);
      }
    }
  }

  // An object whose keys a frame document sets on its root: each data-* key is read there.
  #handedNames(object: ObjectLiteralExpression, world: World): void {
    const at = atOf(this.#world.fileOfSource(object.getSourceFile()), object);
    for (const property of object.properties) {
      const name = isPropertyAssignment(property) || isShorthandPropertyAssignment(property) ? property.name : undefined;
      if (name !== undefined && isComputedPropertyName(name)) {
        this.#sites.push({ at, world, key: true, name: name.expression, dataset: false, write: false, read: true, value: null });
      } else if (name !== undefined && (isIdentifier(name) || isStringLiteral(name)) && name.text.startsWith(DATA)) {
        this.read(name.text, undefined, world);
      }
    }
  }

  #selectorTemplate(node: TemplateExpression, world: World): void {
    const key = `${nodeKey(node)}|${world}`;
    if (!this.#selectorKeys.has(key)) {
      this.#selectorKeys.add(key);
      this.#selectorTemplates.push({ node, world, at: atOf(this.#world.fileOfSource(node.getSourceFile()), node) });
    }
  }

  #scriptNameReads(textsOf: Answers): void {
    for (const { node, world: reader } of this.#scriptNames) {
      for (const { text, parts } of textsOf.get(node) ?? []) {
        if (parts === undefined && DATA_NAME.test(text)) {
          this.read(text, undefined, reader);
        }
      }
    }
  }

  #testIdSites(textsOf: Answers): void {
    for (const { node, world: reader } of this.#testIdLookups) {
      const texts = textsOf.get(node) ?? null;
      if (texts === null) {
        const at = atOf(this.#world.fileOfSource(node.getSourceFile()), node);
        this.unresolved.push({ text: printed(node), at, world: reader, why: "a getByTestId value no hop resolves" });
      }
      for (const text of texts ?? []) {
        if (text.parts === undefined) {
          this.read(TEST_ID, text.text, reader);
        } else {
          this.read(TEST_ID, undefined, reader);
          this.testIdPatterns.push({ pattern: text, world: reader });
        }
      }
    }
  }

  #filterSites(): void {
    const filters = this.#run.watched(HELD_PASSES.filters, () => this.#held.elementsOf(this.#filterReads.map(({ node }) => node)));
    for (const [index, { node, at, world: reader }] of this.#filterReads.entries()) {
      const names = filters[index] ?? null;
      if (names === null) {
        this.unresolved.push({ text: printed(node), at, world: reader, why: "an attributeFilter list no hop resolves" });
      }
      for (const name of names ?? []) {
        this.#siteName({ at, world: reader, key: false, name: name.text, dataset: false, write: false, read: true, value: null }, name, []);
      }
    }
  }

  *#declaredIn(member: PropertyAccessExpression): APIRequestGenerator<readonly (string | null)[]> {
    const symbol = yield* this.#world.checker.getSymbolAtLocation.gen(member);
    return (symbol?.declarations ?? []).map((handle) => this.#world.fileOf(handle));
  }

  #site(site: Site, textsOf: Answers): void {
    const names = typeof site.name === "string" ? [{ text: site.name, open: false }] : (textsOf.get(site.name) ?? null);
    if (names === null) {
      if (!site.key && (site.write || site.read)) {
        const text = typeof site.name === "string" ? site.name : printed(site.name);
        this.unresolved.push({ text, at: site.at, world: site.world, why: `an attribute ${site.write ? "write" : "read"} whose name no hop resolves` });
      }
      return;
    }
    const values = writtenValues(site.value, textsOf);
    for (const name of names) {
      this.#siteName(site, name, values);
    }
    this.#heldTestIds(site, values, textsOf);
    this.#openWrite(site, names);
  }

  // The plain test ids a write holds join the literal ones, each judged against the lookups that name it.
  #heldTestIds(site: Site, values: readonly string[], textsOf: Answers): void {
    if (!(site.write && namesTestId(site, textsOf))) {
      return;
    }
    for (const value of values) {
      if (value !== ANY && TEST_ID_VALUE.test(value) && !this.testIds.has(value)) {
        this.testIds.set(value, site.at);
      }
    }
  }

  // A write whose name a wide part leaves open is listed: the pass cannot say which names it writes.
  #openWrite(site: Site, names: readonly Text[]): void {
    const open = names.find((name) => name.open && (site.dataset || name.text.startsWith(DATA)));
    if (site.write && open !== undefined) {
      const text = typeof site.name === "string" ? site.name : printed(site.name);
      this.unresolved.push({
        text,
        at: site.at,
        world: site.world,
        why: `an attribute write a wide part leaves open after "${open.text}", so the pass cannot name what it writes`,
      });
    }
  }

  #siteName(site: Site, found: Text, values: readonly string[]): void {
    if (found.parts !== undefined) {
      this.#sitePattern(site, site.dataset ? prefixed(kebabbed(found)) : found);
      return;
    }
    const { text, open } = found;
    const name = site.dataset ? `${DATA}${kebab(text)}` : text;
    if (!name.startsWith(DATA)) {
      return;
    }
    // An open write is listed unresolved (#openWrite) and writes every name its head starts, once the head holds a name
    // part of its own: a bare `data-` head is only the namespace, so it writes none. An open read reads every name its
    // head starts.
    if (open) {
      if (site.write && name.length > DATA.length) {
        this.writeHeads.add(name);
      }
      if (site.read) {
        addWorld(this.readHeads, name, site.world);
      }
      return;
    }
    if (site.write) {
      this.#write(name, site.at, values);
    }
    if (site.read) {
      this.read(name, undefined, site.world);
    }
  }

  // A template of finite lists is kept whole: its names are the product of its lists, never built (./patterns.ts).
  #sitePattern(site: Site, pattern: Text): void {
    if (!meets(pattern, NAMESPACE)) {
      return;
    }
    if (site.write) {
      this.writePatterns.push({ pattern, at: site.at });
    }
    if (site.read) {
      this.readPatterns.push({ pattern, world: site.world });
    }
  }

  // A whole data-* string no site reached names a hook through code the checker cannot follow; a whole string equal to
  // a plain test id may be a lookup's. Each is listed with its holder.
  #unreached(): void {
    const testIdReads = this.valueReads.get(TEST_ID);
    for (const { node, at, world } of this.#whole) {
      if (this.#held.reached(node)) {
        continue;
      }
      if (DATA_NAME.test(node.text)) {
        this.unresolved.push({ text: node.text, at, world, why: holderOf(node) });
      } else if (this.testIds.has(node.text) && this.testIds.get(node.text) !== at && testIdReads?.has(node.text) !== true) {
        this.unresolved.push({ text: node.text, at, world, why: `a string equal to a data-testid value: ${holderOf(node)}` });
      }
    }
  }
}

// Who must declare a pending call's method: the DOM library, a test runner, or the platform's keyed collections.
const DECLARERS = ["dom", "runner", "collection"] as const;
type Declarer = (typeof DECLARERS)[number];

interface PendingCall {
  readonly method: Node;
  readonly declarer: Declarer;
  readonly site: () => void;
}

// Whether every declaration a method name resolves to is its declarer's.
function* declaredByDeclarer(world: NativeWorld, method: Node, declarer: Declarer): APIRequestGenerator<boolean> {
  const symbol = yield* resolvedSymbol(world, method);
  const declarations = symbol?.declarations ?? [];
  if (declarations.length === 0) {
    return false;
  }
  if (declarer === "collection") {
    const member = yield* platformMember(world, symbol);
    return member?.container !== null && member?.container !== undefined && MODEL_COLLECTIONS.has(member.container);
  }
  if (declarer === "dom") {
    return (yield* all(...declarations.map((handle) => world.isDefaultLibrary(handle)))).every(Boolean);
  }
  const packages = yield* all(...declarations.map((handle) => world.packageOf(handle)));
  return packages.every((pkg) => pkg !== null && TEST_RUNNERS.has(pkg));
}

function calleeName(callee: Expression): string | null {
  if (isPropertyAccessExpression(callee)) {
    return callee.name.text;
  }
  return isIdentifier(callee) ? callee.text : null;
}

// A string in a key position names a property, never a value a site could take: an object key, a destructured
// property, the left of `in`, an element access's key. A key that names a data-* attribute is judged where the record
// meets the DOM (a JSX attribute or a spread), or as a record write.
function isKey(node: Node): boolean {
  const { parent } = node;
  return (
    ((isPropertyAssignment(parent) || isBindingElement(parent)) && sameNode(isBindingElement(parent) ? parent.propertyName : parent.name, node)) ||
    (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.InKeyword && sameNode(parent.left, node)) ||
    (isElementAccessExpression(parent) && sameNode(parent.argumentExpression, node))
  );
}

// The value a plain assignment stores into `node`, when `node` is its target.
function assignedValue(node: Node): Expression | undefined {
  const { parent } = node;
  return isBinaryExpression(parent) && sameNode(parent.left, node) && parent.operatorToken.kind === SyntaxKind.EqualsToken ? parent.right : undefined;
}

// The platform's `element.dataset` and a mutation record's `attributeName`, by their declarations.
const isDataset = (node: Expression, names: LibraryNames): boolean =>
  isPropertyAccessExpression(node) && node.name.text === DATASET && names.declaredBy(node.name, PLATFORM);

const isRecordName = (node: Expression, names: LibraryNames): boolean =>
  isPropertyAccessExpression(node) && node.name.text === RECORD_NAME && names.declaredBy(node.name, PLATFORM);

const isModelMember = (node: Expression): node is PropertyAccessExpression => isPropertyAccessExpression(node) && MODEL_MEMBERS.has(node.name.text);

// Whether a site's name can be the test id: its fixed name, or a closed name the follow resolved it to.
function namesTestId(site: Site, textsOf: Answers): boolean {
  const names = typeof site.name === "string" ? [{ text: site.name, open: false }] : (textsOf.get(site.name) ?? []);
  return names.some(({ text, open, parts }) => !open && parts === undefined && (site.dataset ? `${DATA}${kebab(text)}` : text) === TEST_ID);
}

// The texts a value's type allows: each member of a literal or a literal union, or null for a wide type.
function* typedTexts(world: NativeWorld, node: Expression): APIRequestGenerator<Texts> {
  const typed = yield* literalValues(yield* world.checker.getTypeAtLocation.gen(node));
  return typed === null ? null : typed.map((text) => ({ text, open: false }));
}

// What a write site's value can be: its fixed values, else what the checker holds, any value when that is wide.
function writtenValues(value: Site["value"], textsOf: Answers): readonly string[] {
  if (value === null) {
    return [ANY];
  }
  if (!isExpression(value)) {
    return value;
  }
  const texts = textsOf.get(value) ?? null;
  return texts === null ? [ANY] : texts.flatMap((text) => spelledOut(text) ?? [ANY]);
}

// Every whole text a closed value spells: a template's parts multiplied out, each span one of its alternatives, so a
// written `${b}-s` of `b` in `seed | kay` writes `seed-s` and `kay-s`. Null when a part is open: it can spell any name.
function spelledOut({ text, open, parts }: Text): readonly string[] | null {
  if (open) {
    return null;
  }
  if (parts === undefined) {
    return [text];
  }
  let spelled: readonly string[] = [""];
  for (const part of parts) {
    const options = typeof part === "string" ? [[part]] : part.map(spelledOut);
    if (options.some((option) => option === null)) {
      return null;
    }
    const tails = options.flatMap((option) => option ?? []);
    spelled = spelled.flatMap((head) => tails.map((tail) => `${head}${tail}`));
  }
  return spelled;
}

// A value the page-script reach asks for, at a property path inside it: `job.script` is `job` at `script`.
interface Reached {
  readonly node: Node;
  readonly path: readonly string[];
}

// The templates whose text the values a sink is handed can take hold. One rule carries every route: a value is what its
// syntax builds it from (branches, operands, elements, spreads, a tagged template), what its name's declarations hold
// (an initializer, a field, a getter's returns, a parameter's default and what each caller hands it, every later
// assignment and every argument a method call on it takes), and a call's returns, or for a library method with no body
// its receiver and arguments. A member read is its declaration's value and its object's value at that member, so a
// parameter's `job.script` reads back to the caller's `{ script }`, shorthand included. A function holds no text.
//
// One graph of these steps serves the whole scan: each value at each member path is stepped from once, a level of the
// walk at a time across every sink, so a declaration many sinks reach asks for its references once. A sink's answer is
// then read off the graph: what its values reach (ValueReach.values), or whether one reaches a literal a test passes
// (ValueReach.reaching), with no further asks.
class ValueReach {
  readonly #world: NativeWorld;
  // each value at a member path, by its key, and the keys it steps to
  readonly #states = new Map<string, Reached>();
  readonly #steps = new Map<string, readonly string[]>();
  // how many member paths each node is held at, and where a value outside that budget went
  readonly #paths = new Map<string, number>();
  readonly #keys = new Map<string, string | null>();
  #levels = 0;

  constructor(world: NativeWorld) {
    this.#world = world;
  }

  /** How many levels the walk has stepped, and how many values it has stepped from. */
  get progress(): { readonly levels: number; readonly values: number } {
    return { levels: this.#levels, values: this.#steps.size };
  }

  /** Step from every value `from` reaches that no earlier walk stepped from, a level at a time. */
  *grow(from: readonly Reached[]): APIRequestGenerator<void> {
    let level = this.#admit(from);
    while (level.length > 0) {
      this.#levels += 1;
      const held = yield* allOf(level.map((key) => heldBy(this.#world, this.#state(key))));
      const next: string[] = [];
      for (const [at, key] of level.entries()) {
        const reached = this.#state(key);
        const fresh: string[] = [];
        const keys = [...builtFrom(reached), ...(held[at] ?? [])].flatMap((value) => {
          const step = this.#keyOf(value, fresh);
          return step === null ? [] : [step];
        });
        this.#steps.set(key, keys);
        next.push(...fresh);
      }
      level = next;
    }
  }

  /** The templates, strings and object literals the values `from` reach, once {@link ValueReach.grow} walked them. */
  values(from: readonly Reached[]): ReachedValues {
    const found = { templates: [] as TemplateExpression[], literals: [] as string[], objects: [] as ObjectLiteralExpression[] };
    const seen = new Set<string>();
    const queue = from.flatMap((reached) => this.#known(reached));
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const reached = this.#state(key);
      if (reached.path.length === 0) {
        collect(reached.node, found);
      }
      queue.push(...(this.#steps.get(key) ?? []));
    }
    return found;
  }

  /** Which of `from` reach a plain string `test` passes, once {@link ValueReach.grow} walked them: one walk back from
   *  each such string over the whole graph. */
  reaching(from: readonly Reached[], test: (text: string) => boolean): readonly boolean[] {
    const back = new Map<string, string[]>();
    for (const [key, steps] of this.#steps) {
      for (const step of steps) {
        back.getOrInsertComputed(step, () => []).push(key);
      }
    }
    const marked = new Set<string>();
    const queue = [...this.#states].flatMap(([key, { node, path }]) =>
      path.length === 0 && (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) && test(node.text) ? [key] : [],
    );
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (!marked.has(key)) {
        marked.add(key);
        queue.push(...(back.get(key) ?? []));
      }
    }
    return from.map((reached) => this.#known(reached).some((key) => marked.has(key)));
  }

  #state(key: string): Reached {
    const reached = this.#states.get(key);
    if (reached === undefined) {
      throw new Error(`the value reach has no value under ${key}`);
    }
    return reached;
  }

  #admit(from: readonly Reached[]): string[] {
    const fresh: string[] = [];
    for (const reached of from) {
      this.#keyOf(reached, fresh);
    }
    return fresh;
  }

  // The key a value was walked under, if it was.
  #known(reached: Reached): readonly string[] {
    const key = this.#keys.get(`${nodeKey(reached.node)}|${reached.path.join(".")}`);
    return key === undefined || key === null ? [] : [key];
  }

  // The key a value is walked under, adding it to `fresh` when it is new; null past the deepest path. Past its budget a
  // node is reached whole, which holds every member: more templates asked, never one lost.
  #keyOf(reached: Reached, fresh: string[]): string | null {
    const at = nodeKey(reached.node);
    const asked = `${at}|${reached.path.join(".")}`;
    const known = this.#keys.get(asked);
    if (known !== undefined) {
      return known;
    }
    const held = this.#paths.get(at) ?? 0;
    const next = held >= PATHS_PER_NODE ? { node: reached.node, path: [] } : reached;
    const key = next.path.length > REACH_PATH ? null : `${at}|${next.path.join(".")}`;
    this.#keys.set(asked, key);
    if (key !== null && !this.#states.has(key)) {
      this.#states.set(key, next);
      this.#paths.set(at, held + 1);
      fresh.push(key);
    }
    return key;
  }
}

// A value the reach found whole: a template, a plain string or an object literal.
function collect(
  node: Node,
  found: { readonly templates: TemplateExpression[]; readonly literals: string[]; readonly objects: ObjectLiteralExpression[] },
): void {
  if (isTemplateExpression(node)) {
    found.templates.push(node);
  } else if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    found.literals.push(node.text);
  } else if (isObjectLiteralExpression(node)) {
    found.objects.push(node);
  }
}

// The deepest member path the reach carries. A script's text sits a member or two inside the object a sink is handed
// (`job.script`, `{ params: { expression } }`); a walk that steps into its own member (`node = node.parent`) would
// grow the path without end.
const REACH_PATH = 4;
// The most member paths the reach carries one node at. Routes through a shared helper's call sites in turn spell paths
// in every order of the members they step through, a number exponential in the path's length.
const PATHS_PER_NODE = 64;
// The heartbeat's view of the reach: the levels it has stepped and the values it has stepped from.
const REACH_GAUGES = { levels: "dom reach levels", values: "dom reach values" } as const;

// What the reach found: the templates, and the plain strings, a value's text is built from.
interface ReachedValues {
  readonly templates: readonly TemplateExpression[];
  readonly literals: readonly string[];
  readonly objects: readonly ObjectLiteralExpression[];
}

// An argument that can hold text a held ask reads: not a plain literal, whose text the string pass reads, nor a
// function.
const holdsText = (node: Expression): boolean =>
  !(isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isNumericLiteral(node) || isArrowFunction(node) || isFunctionExpression(node));

// The arguments a call hands a selector or CSS sink: a DOM member's (SELECTOR_MEMBERS), a CSS file's content
// (FILE_WRITES), a playwright-core parameter it declares a selector, or a house CSS reader's (CSS_READERS).
function* sinkArguments(world: NativeWorld, call: CallExpression): APIRequestGenerator<readonly SinkArgument[]> {
  const callee = call.expression;
  const symbol = yield* resolvedSymbol(world, isPropertyAccessExpression(callee) ? callee.name : callee);
  const member = yield* platformMember(world, symbol);
  return member === null ? yield* declaredSinks(world, symbol, call) : platformSinks(member, call);
}

// The arguments a call of a platform member hands a sink: a DOM member's selector or CSS, or a `.css` file's content.
function platformSinks(member: PlatformMember, call: CallExpression): readonly SinkArgument[] {
  const key = `${member.container ?? member.module ?? ""}.${member.name}`;
  const index = SELECTOR_MEMBERS.get(key);
  if (index !== undefined) {
    return texts(call.arguments.slice(index, index + 1));
  }
  const [path, content] = call.arguments;
  if (!FILE_WRITES.has(key) || path === undefined || content === undefined) {
    return [];
  }
  return [{ node: content, path: [], keys: false, cssPath: { node: path, path: [] } }];
}

// The arguments a call of a library or house function hands a sink: a playwright-core selector parameter, or a house
// CSS reader's text and, for a frame document, its root attributes.
function* declaredSinks(world: NativeWorld, symbol: NativeSymbol | undefined, call: CallExpression): APIRequestGenerator<readonly SinkArgument[]> {
  const found: SinkArgument[] = [];
  for (const handle of symbol?.declarations ?? []) {
    const declaration = yield* handle.resolve.gen();
    if (declaration === undefined) {
      continue;
    }
    if ((yield* world.packageOf(handle)) === PLAYWRIGHT_CORE && (isMethodSignatureDeclaration(declaration) || isFunctionDeclaration(declaration))) {
      found.push(
        ...texts(
          declaration.parameters.flatMap((parameter, index) =>
            nameTextOf(parameter.name) === PLAYWRIGHT_SELECTOR ? call.arguments.slice(index, index + 1) : [],
          ),
        ),
      );
    }
    found.push(
      ...readerSinks(
        CSS_READERS.find(({ file, name }) => file === world.fileOf(handle) && name === symbol?.name),
        call,
      ),
    );
  }
  return found;
}

// What a call hands a house CSS reader: its text, and for a frame document the object whose keys it sets on its root.
function readerSinks(reader: (typeof CSS_READERS)[number] | undefined, call: CallExpression): readonly SinkArgument[] {
  const argument = reader === undefined ? undefined : call.arguments[reader.argument];
  if (argument === undefined) {
    return [];
  }
  return [{ node: argument, path: [], keys: false }, ...(reader?.attributes === undefined ? [] : [{ node: argument, path: [reader.attributes], keys: true }])];
}

// A value a sink reads, at a member of it: its text, or with `keys` the names of the object it is.
interface SinkArgument extends Reached {
  readonly keys: boolean;
  /** A file write's path: the write is a sink only when the path reaches a `.css` name. */
  readonly cssPath?: Reached;
}

const texts = (nodes: readonly Expression[]): readonly SinkArgument[] => nodes.map((node) => ({ node, path: [], keys: false }));

// The text an assignment hands a DOM property that takes CSS or a document (SELECTOR_PROPERTIES).
function* assignedSink(world: NativeWorld, assignment: BinaryExpression): APIRequestGenerator<readonly SinkArgument[]> {
  const target = assignment.left;
  if (!isPropertyAccessExpression(target)) {
    return [];
  }
  const member = yield* platformMember(world, yield* resolvedSymbol(world, target.name));
  return member !== null && SELECTOR_PROPERTIES.has(`${member.container ?? ""}.${member.name}`) ? texts([assignment.right]) : [];
}

const nameTextOf = (name: Node): string | null => (isIdentifier(name) ? name.text : null);

// A tag's own name when it is an identifier or a member of one (`String.raw`), else null: any other tag's value is its
// function's, not a name the scan can decide.
function tagName(tag: Expression): string | null {
  if (isIdentifier(tag)) {
    return tag.text;
  }
  return isPropertyAccessExpression(tag) && isIdentifier(tag.expression) ? `${tag.expression.text}.${tag.name.text}` : null;
}

// The template a tagged template hands through: its own template when the tag returns its text as written (a spelling
// tag), else none, since a tag's value is its function's, not the template's literal spelling.
function templateSpelling(node: { readonly tag: Expression; readonly template: Node }): readonly Node[] {
  const tag = tagName(node.tag);
  return tag !== null && SPELLING_TEMPLATE_TAG_NAMES.has(tag) ? [node.template] : [];
}

// The values a value is built from in its own syntax.
function builtFrom({ node, path }: Reached): readonly Reached[] {
  const at = (nodes: readonly Node[]): readonly Reached[] => nodes.map((value) => ({ node: value, path }));
  if (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node) || isSpreadElement(node)) {
    return at([node.expression]);
  }
  if (isConditionalExpression(node)) {
    return at([node.whenTrue, node.whenFalse]);
  }
  if (isBinaryExpression(node)) {
    return at([node.left, node.right]);
  }
  if (isTemplateExpression(node)) {
    return path.length === 0 ? node.templateSpans.map(({ expression }) => ({ node: expression, path })) : [];
  }
  if (isTaggedTemplateExpression(node)) {
    return at(templateSpelling(node));
  }
  if (isArrayLiteralExpression(node)) {
    return at(node.elements);
  }
  if (isObjectLiteralExpression(node) || isJsxAttributes(node)) {
    return objectValues(node, path);
  }
  if (isJsxExpression(node) && node.expression !== undefined) {
    return at([node.expression]);
  }
  return [];
}

// An object literal's or a JSX element's attributes' values: at its member when the path names one, else every
// member's. A spread holds members too, so it is read at the whole path.
function objectValues(node: ObjectLiteralExpression | JsxAttributes, [name, ...rest]: readonly string[]): readonly Reached[] {
  const members: readonly Node[] = node.properties;
  return members.flatMap((property): Reached[] => {
    if (isJsxSpreadAttribute(property)) {
      return [{ node: property.expression, path: name === undefined ? [] : [name, ...rest] }];
    }
    const value = memberValue(property);
    if (value === undefined) {
      return [];
    }
    if (name !== undefined && value.name !== name) {
      return [];
    }
    return [{ node: value.node, path: name === undefined ? [] : rest }];
  });
}

// A member's name and the node that holds its value; undefined for a member that holds no text.
function memberValue(property: Node): { readonly name: string | null; readonly node: Node } | undefined {
  if (isJsxAttribute(property)) {
    return property.initializer === undefined ? undefined : { name: nameTextOf(property.name), node: property.initializer };
  }
  if (!(isPropertyAssignment(property) || isShorthandPropertyAssignment(property) || isGetAccessorDeclaration(property))) {
    return undefined;
  }
  const named = property.name;
  const name = isIdentifier(named) || isStringLiteral(named) ? named.text : null;
  return { name, node: isPropertyAssignment(property) ? property.initializer : property };
}

// What the checker resolves a value to: a call's returns, a name's or a member's declarations, a shorthand's value.
function* heldBy(world: NativeWorld, { node, path }: Reached): APIRequestGenerator<readonly Reached[]> {
  if (isCallExpression(node) || isNewExpression(node)) {
    return yield* scriptReturns(world, node, path);
  }
  if (isIdentifier(node)) {
    return yield* declaredValues(world, yield* resolvedSymbol(world, node), path);
  }
  if (isPropertyAccessExpression(node)) {
    return [...(yield* declaredValues(world, yield* resolvedSymbol(world, node.name), path)), { node: node.expression, path: [node.name.text, ...path] }];
  }
  if (isElementAccessExpression(node) && isStringLiteral(node.argumentExpression)) {
    return [{ node: node.expression, path: [node.argumentExpression.text, ...path] }];
  }
  if (isShorthandPropertyAssignment(node)) {
    return yield* declaredValues(world, yield* aliasTarget(world.checker, yield* world.checker.getShorthandAssignmentValueSymbol.gen(node)), path);
  }
  if (isGetAccessorDeclaration(node)) {
    return returnsOf(node).map((value) => ({ node: value, path }));
  }
  return [];
}

// A call's returns, or the receiver and arguments of a method with no body: a library's string or list method, or a
// platform constructor such as `String` or `Function`.
function* scriptReturns(world: NativeWorld, call: CallExpression | NewExpression, path: readonly string[]): APIRequestGenerator<readonly Reached[]> {
  const callee = call.expression;
  const symbol = yield* resolvedSymbol(world, isPropertyAccessExpression(callee) ? callee.name : callee);
  const found: Reached[] = [];
  for (const handle of symbol?.declarations ?? []) {
    const declaration = world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
    found.push(...returnedOrHanded(declaration, call).map((value) => ({ node: value, path })));
  }
  return found;
}

// A declaration's returns when it has a body, else the receiver and arguments the call hands it.
function returnedOrHanded(declaration: Node | undefined, call: CallExpression | NewExpression): readonly Node[] {
  const fn = declaration !== undefined && isVariableDeclaration(declaration) ? declaration.initializer : declaration;
  if (fn !== undefined && isFunctionLike(fn) && fn.body !== undefined) {
    return returnsOf(fn);
  }
  const callee = call.expression;
  return [...(isPropertyAccessExpression(callee) ? [callee.expression] : []), ...(call.arguments ?? [])];
}

// What a symbol's declarations hold: an initializer, a field's or a getter's value, a parameter's default and what each
// caller hands it, and what a variable is assigned or handed by a method call on it after its declaration.
function* declaredValues(world: NativeWorld, symbol: NativeSymbol | undefined, path: readonly string[]): APIRequestGenerator<readonly Reached[]> {
  const found: Reached[] = [];
  for (const handle of symbol?.declarations ?? []) {
    const declaration = world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
    if (declaration === undefined) {
      continue;
    }
    found.push(...ownValues(declaration).map((value) => ({ node: value, path })));
    if (isVariableDeclaration(declaration)) {
      found.push(...(yield* laterValues(world, declaration.name)).map((value) => ({ node: value, path })));
    }
    if (isParameterDeclaration(declaration) && isFunctionLike(declaration.parent)) {
      found.push(...(yield* handedTo(world, declaration.parent, declaration)).map((value) => ({ node: value, path })));
    }
    if (isBindingElement(declaration)) {
      found.push(...(yield* destructuredFrom(world, declaration, path)));
    }
  }
  return found;
}

// A destructured name holds its source's value at the member it names: `({ css }) =>` reads each caller's `css`.
function* destructuredFrom(world: NativeWorld, element: BindingElement, path: readonly string[]): APIRequestGenerator<readonly Reached[]> {
  const pattern = element.parent;
  const named = element.propertyName ?? element.name;
  const name = named === undefined ? null : nameTextOf(named);
  if (!isObjectBindingPattern(pattern) || name === null) {
    return [];
  }
  const source = pattern.parent;
  const at = [name, ...path];
  const held: Node[] = [];
  if ((isParameterDeclaration(source) || isVariableDeclaration(source)) && source.initializer !== undefined) {
    held.push(source.initializer);
  }
  if (isParameterDeclaration(source) && isFunctionLike(source.parent)) {
    held.push(...(yield* handedTo(world, source.parent, source)));
  }
  return held.map((value) => ({ node: value, path: at }));
}

// What a declaration holds by its own syntax: a getter or a shorthand as itself, else its initializer.
function ownValues(declaration: Node): readonly Node[] {
  if (isGetAccessorDeclaration(declaration) || isShorthandPropertyAssignment(declaration)) {
    return [declaration];
  }
  const initialized =
    isVariableDeclaration(declaration) || isPropertyAssignment(declaration) || isPropertyDeclaration(declaration) || isParameterDeclaration(declaration);
  return initialized && declaration.initializer !== undefined ? [declaration.initializer] : [];
}

// What a variable takes after its declaration: the right side of each assignment to it (`=`, `+=`), and the arguments
// of each method call on it (`lines.push(tpl)`).
function* laterValues(world: NativeWorld, name: Node): APIRequestGenerator<readonly Node[]> {
  const groups = yield* world.referencedSymbolsOf(name);
  const references = yield* all(
    ...groups.flatMap(({ references: handles }) => handles.filter((handle) => world.fileOf(handle) !== null).map((handle) => handle.resolve.gen())),
  );
  return references.flatMap((reference): readonly Node[] => {
    const parent = reference?.parent;
    if (reference === undefined || parent === undefined) {
      return [];
    }
    if (isBinaryExpression(parent) && sameNode(parent.left, reference) && ASSIGNMENTS.has(parent.operatorToken.kind)) {
      return [parent.right];
    }
    const call = parent.parent;
    return isPropertyAccessExpression(parent) && sameNode(parent.expression, reference) && isCallExpression(call) && sameNode(call.expression, parent)
      ? call.arguments
      : [];
  });
}

// What each caller of `fn` hands `parameter`. A JSX element that names `fn` as its tag hands its attributes as the
// first parameter, the props.
function* handedTo(world: NativeWorld, fn: FunctionLike, parameter: Node): APIRequestGenerator<readonly Node[]> {
  const index = fn.parameters.findIndex((candidate) => sameNode(candidate, parameter));
  return (yield* world.callUsagesOf(fn)).flatMap(({ name: reference, call }) => {
    const tag = reference.parent;
    if (index === 0 && (isJsxOpeningElement(tag) || isJsxSelfClosingElement(tag)) && sameNode(tag.tagName, reference)) {
      return [tag.attributes];
    }
    const argument =
      call !== undefined && isCallExpression(call) && (sameNode(call.expression, reference) || sameNode(call.expression, reference.parent))
        ? call.arguments[index]
        : undefined;
    return argument === undefined ? [] : [argument];
  });
}

// The script parameter a `send` names, when every declaration of the `send` is a member of playwright-core's DevTools
// session and its command, a literal or a constant's literal type, is a script command; else null.
function* cdpScript(world: NativeWorld, method: Node, command: Expression): APIRequestGenerator<string | null> {
  const symbol = yield* resolvedSymbol(world, method);
  const handles = symbol?.declarations ?? [];
  const declarations = yield* all(...handles.map((handle) => handle.resolve.gen()));
  const packages = yield* all(...handles.map((handle) => world.packageOf(handle)));
  const session =
    handles.length > 0 &&
    packages.every((name) => name === PLAYWRIGHT_CORE) &&
    declarations.every(
      (declaration) => declaration !== undefined && isInterfaceDeclaration(declaration.parent) && declaration.parent.name.text === CDP.session,
    );
  if (!session) {
    return null;
  }
  const [text] = isStringLiteral(command) ? [command.text] : ((yield* literalValues(yield* world.checker.getTypeAtLocation.gen(command))) ?? []);
  return text === undefined ? null : (CDP_SCRIPTS.get(text) ?? null);
}

// `JSON.stringify(name)` holds what `name` holds, quoted.
function unstringified(node: Expression): Expression {
  if (
    isCallExpression(node) &&
    isPropertyAccessExpression(node.expression) &&
    isIdentifier(node.expression.expression) &&
    node.expression.expression.text === STRINGIFY.holder &&
    node.expression.name.text === STRINGIFY.method &&
    node.arguments[0] !== undefined
  ) {
    return node.arguments[0];
  }
  return node;
}

function addWorld(map: Map<string, Set<World>>, key: string, world: World): void {
  const worlds = map.get(key) ?? new Set<World>();
  worlds.add(world);
  map.set(key, worlds);
}

const isExpression = (value: Site["value"]): value is Expression => value !== null && !Array.isArray(value);

function atOf(file: string, node: Node): string {
  const source = node.getSourceFile();
  return `${file}:${String(editorLineOf(source, node.getStart(source)))}`;
}

// A namespaced JSX name (`xlink:href`) is never a data-* attribute.
const attributeName = (node: JsxAttribute): string => (isIdentifier(node.name) ? node.name.text : "");

const printed = (node: Node): string => node.getText(node.getSourceFile());

// Where an unreached string sits, as the reason no site reaches it.
function holderOf(node: Node): string {
  const { parent } = node;
  if (isCallExpression(parent)) {
    return `handed to ${printed(parent.expression)}(), which no attribute site follows`;
  }
  if (isVariableDeclaration(parent) || isPropertyAssignment(parent)) {
    return `held by ${printed(parent.name)}, which no attribute site reads`;
  }
  if (isArrayLiteralExpression(parent)) {
    return "an element of a list no attribute site reads";
  }
  if (isJsxAttribute(parent)) {
    return `the value of the ${attributeName(parent)} prop, which no attribute site follows`;
  }
  if (isBinaryExpression(parent)) {
    return `an operand of ${printed(parent)}, never handed to an attribute site`;
  }
  return "a string no attribute site reaches";
}

// The installed direct dependencies of every package, as real paths: a pnpm store keeps a package's own dependencies
// beside it, never inside it.
function dependencyDirs(root: string): readonly string[] {
  const dirs = new Set<string>();
  for (const modules of globSync(DEPENDENCIES, { cwd: root })) {
    for (const entry of readdirSync(join(root, modules), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const at = join(root, modules, entry.name);
      const packages = entry.name.startsWith("@") ? readdirSync(at).map((name) => join(at, name)) : [at];
      for (const dir of packages) {
        dirs.add(realpathSync(dir));
      }
    }
  }
  return [...dirs];
}

// A dependency's own code files: a nested node_modules directory holds other packages, so the walk never enters one.
function codeFiles(dir: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== NODE_MODULES) {
      files.push(...codeFiles(join(dir, entry.name)));
    } else if (entry.isFile() && DEPENDENCY_CODE.test(entry.name)) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

// The names among `names` some installed dependency's own code writes, and how many code files the dependencies list. A
// dependency writes a name only as a whole token: a whole string (an attribute call's argument, a JSX key, a class), a
// whole class in a class string, or a `dataset` member. A name inside a longer word is no spelling of it.
function dependencySpelled(root: string, names: readonly string[]): { readonly spelled: ReadonlySet<string>; readonly files: number } {
  const spelled = new Set<string>();
  if (names.length === 0) {
    return { spelled, files: 0 };
  }
  const wanted = new Set(names);
  const take = (token: string): void => {
    if (wanted.delete(token)) {
      spelled.add(token);
    }
  };
  const files = dependencyDirs(root).flatMap(codeFiles);
  for (const path of files) {
    // a file can add only a name no earlier file spelled, so the read ends once every name is spelled
    if (wanted.size === 0) {
      break;
    }
    takeSpelled(readFileSync(path, "utf8"), take);
  }
  return { spelled, files: files.length };
}

// Each whole token a dependency file spells: a whole string, each class of a class string, each `dataset` member.
function takeSpelled(text: string, take: (token: string) => void): void {
  for (const match of text.matchAll(STRING)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    take(value);
    for (const token of value.split(/\s+/u)) {
      if (!token.startsWith(DATA)) {
        take(token);
      }
    }
  }
  for (const match of text.matchAll(SCRIPT_DATASET)) {
    take(`${DATA}${kebab(match[1] ?? "")}`);
  }
}

const NAMESPACE: Text = { text: DATA, open: true };

// A `dataset` template's attribute: each fixed part and alternative in kebab case, which maps letter by letter, under
// the `data-` namespace.
function kebabbed(text: Text): Text {
  return {
    text: kebab(text.text),
    open: text.open,
    ...(text.parts === undefined ? {} : { parts: text.parts.map((part) => (typeof part === "string" ? kebab(part) : part.map(kebabbed))) }),
  };
}

function prefixed(text: Text): Text {
  const parts = text.parts ?? [text.text];
  const [first, ...rest] = parts;
  return {
    text: `${DATA}${text.text}`,
    open: text.open,
    parts: [typeof first === "string" ? `${DATA}${first}` : DATA, ...(typeof first === "string" ? [] : [first ?? []]), ...rest],
  };
}

// The heads among `heads` that `name` starts with: each of its own prefixes looked up, so the cost follows the name's
// length, never the number of heads.
function* headsOf<T>(heads: ReadonlyMap<string, T> | ReadonlySet<string>, name: string): Generator<string> {
  for (let end = 0; end <= name.length; end += 1) {
    const head = name.slice(0, end);
    if (heads.has(head)) {
      yield head;
    }
  }
}

const headed = (heads: ReadonlySet<string>, name: string): boolean => headsOf(heads, name).next().done !== true;

// The fixed text every name a text can be starts with: a template's leading part, a plain text's own.
function leadOf({ text, parts }: Text): string {
  if (parts === undefined) {
    return text;
  }
  const [first] = parts;
  return typeof first === "string" ? first : "";
}

// Whether two texts' fixed leads leave room for one name: one lead starts the other. A cheap test before the automata.
const leadsAgree = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

function ownerCssNames(root: string): ReadonlySet<string> {
  const text = readFileSync(join(root, OWNER_CSS_SURFACE), "utf8");
  return new Set([...text.matchAll(STRING)].map((match) => (match[1] ?? match[2] ?? match[3] ?? "").replace(/^\./u, "")));
}

// The worlds that read a name, by the name itself or by a head a template leaves open.
function readersOf(hooks: Hooks, name: string): ReadonlySet<World> {
  const worlds = new Set(hooks.reads.get(name));
  for (const head of headsOf(hooks.readHeads, name)) {
    for (const world of hooks.readHeads.get(head) ?? []) {
      worlds.add(world);
    }
  }
  const exact: Text = { text: name, open: false };
  for (const { pattern, world } of hooks.readPatterns) {
    if (name.startsWith(leadOf(pattern)) && holds(pattern, name)) {
      worlds.add(world);
    }
  }
  for (const { pattern, world } of hooks.selectorPatterns) {
    if (selects(pattern, exact)) {
      worlds.add(world);
    }
  }
  return worlds;
}

// The worlds that read any name a written template can be: matched part by part, never multiplied out.
function patternReaders(hooks: Hooks, pattern: Text): ReadonlySet<World> {
  const worlds = new Set<World>();
  const add = (readers: Iterable<World>): void => {
    for (const world of readers) {
      worlds.add(world);
    }
  };
  const lead = leadOf(pattern);
  for (const [name, readers] of hooks.reads) {
    if (name.startsWith(lead) && holds(pattern, name)) {
      add(readers);
    }
  }
  for (const [head, readers] of hooks.readHeads) {
    if (leadsAgree(lead, head) && meets(pattern, { text: head, open: true })) {
      add(readers);
    }
  }
  for (const { pattern: read, world } of hooks.readPatterns) {
    if (leadsAgree(lead, leadOf(read)) && meets(pattern, read)) {
      worlds.add(world);
    }
  }
  for (const { pattern: selector, world } of hooks.selectorPatterns) {
    if (selects(selector, pattern)) {
      worlds.add(world);
    }
  }
  return worlds;
}

// A read outside the product only annotates a row, as the graph's roles do (../../engine/state.ts header): a hook only tests or
// tooling read is still one the product never reads.
const annotated = (row: string, readers: ReadonlySet<World>): string =>
  readers.size === 0 ? row : `${row} read by ${WORLDS.filter((world) => readers.has(world)).join(", ")}`;

// What every verdict reads: the sheets, the hooks, the published names and the names judged elsewhere. A mention no
// hop resolves, in a world whose reads count, keeps a name out of the buckets.
interface Verdicts {
  readonly selectors: Selectors;
  readonly hooks: Hooks;
  readonly owner: ReadonlySet<string>;
  readonly unresolved: ReadonlySet<string>;
  readonly unresolvedTestIds: ReadonlySet<string>;
  readonly spelled: ReadonlySet<string>;
  readonly out: { readonly [B in DomBucket]: string[] };
  readonly rows: Map<string, string>;
}

// One entry into its bucket, with the row key the ledger names it by.
function place({ out, rows }: Pick<Verdicts, "out" | "rows">, bucket: DomBucket, entry: string, row: string = entry): void {
  out[bucket].push(entry);
  rows.set(entry, row);
}

function judgeClasses(verdicts: Verdicts, unwritten: readonly string[]): void {
  const { selectors, owner, spelled } = verdicts;
  for (const name of unwritten.filter((candidate) => !spelled.has(candidate))) {
    place(verdicts, owner.has(name) ? "css-class-owner-css-only" : "css-class-unwritten", `${selectors.classes.get(name) ?? ""}:.${name}`);
  }
}

function judgeAttributes(verdicts: Verdicts, unwritten: readonly string[]): void {
  const { selectors, hooks, unresolved, spelled } = verdicts;
  for (const name of unwritten.filter((candidate) => !(spelled.has(candidate) || unresolved.has(candidate)))) {
    const { sheet, values } = selectors.attributes.get(name) ?? { sheet: "", values: new Set<string>() };
    const written = hooks.writes.get(name);
    if (written === undefined) {
      place(verdicts, "css-attr-unwritten", `${sheet}:[${name}]`);
      continue;
    }
    const missing = [...values].filter((value) => !written.values.has(value));
    if (missing.length > 0) {
      // the missing values are the finding, not its identity: a value written later leaves the row as it was
      place(verdicts, "css-attr-value-unwritten", `${sheet}:[${name}=${missing.join("|")}]`, `${sheet}:[${name}=]`);
    }
  }
}

function judgeWrites(verdicts: Verdicts): void {
  const { hooks, owner, unresolved } = verdicts;
  for (const [name, { at }] of hooks.writes) {
    const readers = readersOf(hooks, name);
    if (!(SEALED_NAME.test(name) || [...readers].some((world) => USES.has(world)) || unresolved.has(name))) {
      place(verdicts, owner.has(name) ? "dom-attr-owner-css-only" : "dom-attr-unread", annotated(`${name} ${at}`, readers), name);
    }
  }
  // A template no read can match is one row: its spelling and how many names it can be.
  for (const { pattern, at } of hooks.writePatterns) {
    const readers = patternReaders(hooks, pattern);
    if (!(SEALED_NAME.test(pattern.text) || [...readers].some((world) => USES.has(world)))) {
      const published = [...owner].some((name) => holds(pattern, name));
      const row = `${pattern.text} (${String(nameCount(pattern))} names) ${at}`;
      place(verdicts, published ? "dom-attr-owner-css-only" : "dom-attr-unread", annotated(row, readers), pattern.text);
    }
  }
}

// A test id is read by the product, snap or its tests; another tool's lookup only annotates it.
function judgeTestIds(verdicts: Verdicts): void {
  const { hooks, unresolvedTestIds } = verdicts;
  for (const [value, at] of hooks.testIds) {
    const readers = new Set(hooks.valueReads.get(TEST_ID)?.get(value));
    for (const { pattern, world } of hooks.testIdPatterns) {
      if (holds(pattern, value)) {
        readers.add(world);
      }
    }
    if (!([...readers].some((world) => TEST_ID_USES.has(world)) || unresolvedTestIds.has(value))) {
      place(verdicts, "dom-value-unread", annotated(`${TEST_ID}=${value} ${at}`, readers), `${TEST_ID}=${value}`);
    }
  }
}

function judge(root: string, selectors: Selectors, hooks: Hooks, read: { readonly files: number; readonly sheets: number }): DomReport {
  const classWritten = (name: string): boolean => hooks.tokens.has(name) || headed(hooks.classHeads, name);
  const unwrittenClasses = [...selectors.classes.keys()].filter((name) => !(SEALED_NAME.test(name) || classWritten(name)));
  const unwrittenAttributes = [...selectors.attributes.keys()].filter(
    (name) =>
      !(
        SEALED_NAME.test(name) ||
        hooks.writes.get(name)?.values.has(ANY) === true ||
        headed(hooks.writeHeads, name) ||
        hooks.writePatterns.some(({ pattern }) => name.startsWith(leadOf(pattern)) && holds(pattern, name))
      ),
  );
  const dependency = dependencySpelled(root, [...unwrittenClasses, ...unwrittenAttributes]);
  const out: { readonly [B in DomBucket]: string[] } = {
    "css-class-unwritten": [],
    "css-class-owner-css-only": [],
    "css-attr-unwritten": [],
    "css-attr-value-unwritten": [],
    "dom-attr-unread": [],
    "dom-attr-owner-css-only": [],
    "dom-value-unread": [],
  };
  const verdicts: Verdicts = {
    selectors,
    hooks,
    owner: ownerCssNames(root),
    unresolved: new Set(hooks.unresolved.filter(({ world }) => USES.has(world)).map(({ text }) => text)),
    unresolvedTestIds: new Set(hooks.unresolved.filter(({ world }) => TEST_ID_USES.has(world)).map(({ text }) => text)),
    spelled: dependency.spelled,
    out,
    rows: new Map(),
  };
  judgeClasses(verdicts, unwrittenClasses);
  judgeAttributes(verdicts, unwrittenAttributes);
  judgeWrites(verdicts);
  judgeTestIds(verdicts);
  for (const bucket of DOM_BUCKETS) {
    out[bucket].sort();
  }
  return {
    buckets: out,
    rows: Object.fromEntries(verdicts.rows),
    unresolved: hooks.unresolved.toSorted((a, b) => a.at.localeCompare(b.at) || a.text.localeCompare(b.text)),
    counts: {
      files: read.files,
      sheets: read.sheets,
      classSelectors: selectors.classes.size,
      attributeSelectors: selectors.attributes.size,
      writtenNames: hooks.writes.size + hooks.writePatterns.length,
      readNames: hooks.reads.size,
      followed: hooks.followed,
      steps: hooks.steps,
      reached: hooks.reached,
      dependencyFiles: dependency.files,
    },
    held: hooks.measures,
    bounded: hooks.bounded,
  };
}
