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
//   only annotates its row, as the graph's roles do (./state.ts header), except that a test's `getByTestId` or selector
//   reads a test id, since those hooks exist for tests, and that a snap read ({@link productReader}) counts as the product's,
//   as a ui-audit read does (UI_AUDIT_SOURCE, D357): both run page scripts in the real app.
// - A call is a site only when its method resolves to its declarer: an attribute method to the DOM library,
//   `toHaveAttribute` and `getByTestId` to a test runner's package, a model's `get` and `has` to a platform Map.
// - Script source a string holds runs in a page or a frame, so an attribute call or a `dataset` use it spells is a
//   site of the string's world (SCRIPT_CALL, SCRIPT_DATASET). A snap or ui-audit page script that substitutes a data-*
//   name, bare or through `JSON.stringify`, holds it only to use it in the page, so the substitution reads it. A page
//   script is a template whose text reaches the script argument of a driver's in-page call (IN_PAGE), or the script
//   parameter of a DevTools session's script command (CDP_SCRIPTS), in those worlds:
//   that argument, or a value that flows into it through names, parameters, returns and joins. Any other template
//   there runs in Node, and its substitutions are asked nothing.
// - A read by name of a house attribute model (ATTRIBUTE_MODELS) is an attribute read: snap's DOM snapshot and
//   ui-facts' parsed JSX element hold an element's attributes by name. The member's declaring file decides, so a
//   look-alike record is no model. A `MutationObserver`'s `attributeFilter` list, and a name compared with a mutation
//   record's `attributeName`, are reads: the observer exists to see that attribute change.
// - A computed key is an attribute claim only when its name resolves to a data-* name: most keys name no attribute. A
//   string in a key position (an object key, a destructured property, the left of `in`, an element access's key)
//   names a property, never a value a site could take.
// - A write whose name a wide part leaves open is listed unresolved; it writes every name its head starts once the head
//   holds a name part past the bare `data-` namespace, and none otherwise.
// - A name held away from its site is followed through the checker by ./held.ts: declarations, callers, call returns,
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
  CallExpression,
  ElementAccessExpression,
  Expression,
  JsxAttribute,
  Node,
  NoSubstitutionTemplateLiteral,
  PropertyAccessExpression,
  PropertyAssignment,
  ShorthandPropertyAssignment,
  StringLiteral,
  TemplateExpression,
} from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isJsxAttribute,
  isJsxExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTemplateExpression,
  isTypeAliasDeclaration,
  isTypeNode,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import { kebab } from "../../floor/shared-facts/kebab.ts";
import { SEALED_NAME } from "../../floor/shared-facts/sealed-names.ts";
import { editorLineOf } from "../../floor/typescript/editor-lines.ts";
import type { FunctionLike, NativeWorld } from "../native.ts";
import { isFunctionLike, nodeKey, platformMember, resolvedSymbol, returnsOf, sameNode } from "../native.ts";
import { isProduction } from "../worlds.ts";
import { OWNER_CSS_SURFACE, STRING } from "./css.ts";
import type { AskCost, Text, Texts } from "./held.ts";
import { HeldTexts } from "./held.ts";
import type { LibraryNames } from "./library-names.ts";
import { ATTRIBUTE_FILTER, DATASET, IN_PAGE, libraryNames, PLATFORM, PLAYWRIGHT, PLAYWRIGHT_CORE, RECORD_NAME } from "./library-names.ts";
import { holds, meets, nameCount, selects } from "./patterns.ts";
import { BARE_VARIANT_READ, DATA, NOT_SOURCE, SELECTOR_READ, SHEETS, VARIANT_READ } from "./selectors.ts";
import { literalValues, productReader, testSource } from "./state.ts";
import type { LensVisitor, WalkRun } from "./walk.ts";
import { LensWalk } from "./walk.ts";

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
const CDP_SCRIPTS: ReadonlyMap<string, string> = new Map([
  ["Runtime.evaluate", "expression"],
  ["Runtime.callFunctionOn", "functionDeclaration"],
]);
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
   *  (tooling/src/unwired/ledger.ts) keeps its verdict across moved lines. */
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

/**
 * Whether a reader whose read counts reads a data-* attribute by name: a sheet selector, a selector or Tailwind variant
 * a product or snap string spells, an attribute call, a `dataset` read or an observer filter there, or for a test id a
 * test's lookup too. The member graph credits a written data-* member through it (./analyse.ts `memberBucket`).
 */
export function attributeReads({ hooks }: CollectedHooks): (name: string) => boolean {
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
  /** Reads of a house attribute model by name, kept once the member's declaration proves it is the model's. */
  readonly #modelReads: { readonly member: PropertyAccessExpression; readonly name: Expression; readonly at: string; readonly world: World }[] = [];
  /** The lists a `MutationObserver` filter names: each is an attribute the observer reads. */
  readonly #filterReads: { readonly node: Node; readonly at: string; readonly world: World }[] = [];
  readonly #testIdLookups: { readonly node: Expression; readonly world: World }[] = [];
  /** A page script's substitutions: the names it holds to use in the page. */
  readonly #scriptNames: { readonly node: Expression; readonly world: World }[] = [];
  /** The script argument of each driver call that runs it in the page, in a world whose page scripts read. */
  readonly #pageScripts: { readonly node: Expression; readonly world: World }[] = [];
  /** A script command's `send`, kept until the checker proves its method is the driver's DevTools session's. */
  readonly #cdpScripts: { readonly method: Node; readonly node: Expression; readonly world: World }[] = [];
  /** Calls spelled like an attribute method, a test id lookup or a model lookup, kept until the checker proves the
   *  declaration their method resolves to: the DOM's own, a test runner's, or a platform collection's. */
  readonly #calls: PendingCall[] = [];
  /** Every whole data-* string in a value position, and every string equal to a plain test id candidate. */
  readonly #whole: { readonly node: StringLiteral | NoSubstitutionTemplateLiteral; readonly at: string; readonly world: World }[] = [];

  readonly #held: HeldTexts;
  readonly #run: WalkRun;

  constructor(world: NativeWorld, run: WalkRun) {
    this.#world = world;
    this.#run = run;
    this.#names = libraryNames(world);
    this.#held = new HeldTexts(world);
    run.noted("held most at", () => this.#held.mostAt);
    run.noted("held bounded at", () => this.#held.boundedAt.join(",") || "none");
  }

  get followed(): number {
    return this.#followed;
  }

  get steps(): number {
    return this.#held.steps;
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
    if (parts.some((part) => part.includes("[") || part.includes(DATA))) {
      this.#selectorTemplates.push({ node, world, at });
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

  // A driver call that runs a script in the page, kept with its script argument.
  #pageScript({ expression: callee, arguments: [first, second] }: CallExpression, world: World): boolean {
    if (!(PAGE_SCRIPTS.has(world) && isPropertyAccessExpression(callee))) {
      return false;
    }
    const parameter = callee.name.text === CDP.send && first !== undefined && isStringLiteral(first) ? CDP_SCRIPTS.get(first.text) : undefined;
    if (parameter !== undefined && second !== undefined) {
      this.#cdpScripts.push({ method: callee.name, node: namedValue(second, parameter), world });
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
    const asks: Expression[] = [
      ...this.#selectorTemplates.map(({ node }) => node),
      ...this.#testIdLookups.map(({ node }) => node),
      ...this.#scriptNames.map(({ node }) => node),
      ...this.#sites.flatMap((site) => (typeof site.name === "string" ? [] : [site.name])),
    ];
    const answers = this.#run.watched(HELD_PASSES.names, () => world.batch(asks.map((node) => this.#held.texts(node))));
    const textsOf = new Map<Expression, Texts>(asks.map((node, at) => [node, answers[at] ?? null]));
    const values = this.#sites.flatMap((site) => (isExpression(site.value) ? [{ value: site.value, testId: site.write && namesTestId(site, textsOf) }] : []));
    const held = values.filter(({ testId }) => testId).map(({ value }) => value);
    const typed = values.filter(({ testId }) => !testId).map(({ value }) => value);
    const heldValues = this.#run.watched(HELD_PASSES.testIds, () => world.batch(held.map((node) => this.#held.texts(node))));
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
    const sessions = world.batch(this.#cdpScripts.map(({ method }) => cdpSend(world, method)));
    const scripts = [...this.#pageScripts, ...this.#cdpScripts.filter((_, at) => sessions[at] === true)];
    const byWorld = Map.groupBy(scripts, (script) => script.world);
    const worlds = [...byWorld.keys()];
    const reached = world.batch(
      worlds.map((reader) =>
        scriptTemplates(
          world,
          (byWorld.get(reader) ?? []).map(({ node }) => node),
        ),
      ),
    );
    for (const [at, reader] of worlds.entries()) {
      for (const template of reached[at] ?? []) {
        for (const { expression } of template.templateSpans) {
          this.#scriptNames.push({ node: unstringified(expression), world: reader });
        }
      }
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
    const filters = this.#run.watched(HELD_PASSES.filters, () => this.#world.batch(this.#filterReads.map(({ node }) => this.#held.elements(node))));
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

// The templates whose text the values `from` can take hold: a template itself and those its spans hold, a name's
// initializer, what each caller hands a parameter, a call's returns, a library method's receiver (`parts.join("")`),
// and the branches, operands, elements and property values a value is built from. A function holds no text.
function* scriptTemplates(world: NativeWorld, from: readonly Expression[]): APIRequestGenerator<readonly TemplateExpression[]> {
  const seen = new Set<string>();
  const templates: TemplateExpression[] = [];
  const queue: Node[] = [...from];
  for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
    const key = nodeKey(node);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (isTemplateExpression(node)) {
      templates.push(node);
    }
    queue.push(...builtFrom(node));
    if (isCallExpression(node)) {
      queue.push(...(yield* scriptReturns(world, node)));
    } else if (isIdentifier(node) || isPropertyAccessExpression(node)) {
      queue.push(...(yield* scriptDeclared(world, isPropertyAccessExpression(node) ? node.name : node)));
    }
  }
  return templates;
}

// The values a value is built from in its own syntax.
function builtFrom(node: Node): readonly Node[] {
  if (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node)) {
    return [node.expression];
  }
  if (isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse];
  }
  if (isBinaryExpression(node)) {
    return [node.left, node.right];
  }
  if (isTemplateExpression(node)) {
    return node.templateSpans.map(({ expression }) => expression);
  }
  if (isArrayLiteralExpression(node)) {
    return node.elements;
  }
  if (isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) => (isPropertyAssignment(property) ? [property.initializer] : []));
  }
  return [];
}

// A call's returns, or the receiver of a method whose declaration has no body: a library's string or list method.
function* scriptReturns(world: NativeWorld, call: CallExpression): APIRequestGenerator<readonly Node[]> {
  const callee = call.expression;
  const symbol = yield* resolvedSymbol(world, isPropertyAccessExpression(callee) ? callee.name : callee);
  const found: Node[] = [];
  for (const handle of symbol?.declarations ?? []) {
    const declaration = world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
    const fn = declaration !== undefined && isVariableDeclaration(declaration) ? declaration.initializer : declaration;
    if (fn !== undefined && isFunctionLike(fn) && fn.body !== undefined) {
      found.push(...returnsOf(fn));
    } else if (isPropertyAccessExpression(callee)) {
      found.push(callee.expression);
    }
  }
  return found;
}

// What a name's declarations hold: a variable's or a property's initializer, a parameter's default and what each
// caller hands it.
function* scriptDeclared(world: NativeWorld, name: Node): APIRequestGenerator<readonly Node[]> {
  const symbol = yield* resolvedSymbol(world, name);
  const found: Node[] = [];
  for (const handle of symbol?.declarations ?? []) {
    const declaration = world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
    if (declaration !== undefined && (isVariableDeclaration(declaration) || isPropertyAssignment(declaration) || isParameterDeclaration(declaration))) {
      found.push(...(declaration.initializer === undefined ? [] : [declaration.initializer]));
    }
    if (declaration !== undefined && isParameterDeclaration(declaration) && isFunctionLike(declaration.parent)) {
      found.push(...(yield* handedTo(world, declaration.parent, declaration)));
    }
  }
  return found;
}

// What each caller of `fn` hands `parameter`.
function* handedTo(world: NativeWorld, fn: FunctionLike, parameter: Node): APIRequestGenerator<readonly Node[]> {
  const index = fn.parameters.findIndex((candidate) => sameNode(candidate, parameter));
  return (yield* world.callUsagesOf(fn)).flatMap(({ name: reference, call }) => {
    const argument =
      call !== undefined && isCallExpression(call) && (sameNode(call.expression, reference) || sameNode(call.expression, reference.parent))
        ? call.arguments[index]
        : undefined;
    return argument === undefined ? [] : [argument];
  });
}

// An object literal's value under `name`; any other value whole, for the reach to read every value it holds.
function namedValue(node: Expression, name: string): Expression {
  const property = isObjectLiteralExpression(node)
    ? node.properties.find(
        (candidate) => isPropertyAssignment(candidate) && (isIdentifier(candidate.name) || isStringLiteral(candidate.name)) && candidate.name.text === name,
      )
    : undefined;
  return property !== undefined && isPropertyAssignment(property) ? property.initializer : node;
}

// Whether every declaration of a `send` is a member of playwright-core's DevTools session, never a send of its own.
function* cdpSend(world: NativeWorld, method: Node): APIRequestGenerator<boolean> {
  const symbol = yield* resolvedSymbol(world, method);
  const handles = symbol?.declarations ?? [];
  const declarations = yield* all(...handles.map((handle) => handle.resolve.gen()));
  const packages = yield* all(...handles.map((handle) => world.packageOf(handle)));
  return (
    handles.length > 0 &&
    packages.every((name) => name === PLAYWRIGHT_CORE) &&
    declarations.every((declaration) => declaration !== undefined && isInterfaceDeclaration(declaration.parent) && declaration.parent.name.text === CDP.session)
  );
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

// A read outside the product only annotates a row, as the graph's roles do (./state.ts header): a hook only tests or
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
      dependencyFiles: dependency.files,
    },
    held: hooks.measures,
    bounded: hooks.bounded,
  };
}
