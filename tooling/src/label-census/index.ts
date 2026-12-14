// The accessible-name census: every name or visible-text target a CT or e2e spec writes by hand, classified by
// where production keeps that text (Spine-Testing §9, labels come from their production home).
//
// A site is a string, template, regex, concatenation or `new RegExp` passed as the text argument of a text locator
// or assertion, a page's `toHaveTitle` among them, as the `name`, `hasText` or `hasNotText` of a locator's options, as a `selectOption` label, or as the
// value a name attribute is asserted to hold, or as the value a text read (`textContent`, `innerText`, their `all…`
// forms, or a name attribute's `getAttribute`, through any trim or case change) is compared with by `toBe`, `toEqual`,
// `toStrictEqual`, `toContain`, `toMatch`, `===`, `!==`, `==` or `!=`. A selector string a `locator`, `waitForSelector`
// or DOM query call takes yields one site per name it spells: a `text=` engine value, a `:has-text`, `:text` or
// `:text-is` argument, or the value of a name attribute selector. A `toMatchAriaSnapshot` snapshot yields one site per
// node name and per text content. A conditional or a `??` in that position is read arm by arm, so
// `isMobile ? { name: "You" } : { name: "Me" }` is two sites. A constant the spec declares, a member of a local object
// or list, a `for…of` variable over a local list and a constant imported from a test file, by a relative path or
// through an `@orb/testkit` entry and its `export *` and `export { … } from` re-exports, are followed to their
// literal, and the site is counted once, where the literal is written. A call and a name imported from a production
// package or a `#<package>/*` path are bindings and not sites. A helper the spec declares or imports from a test file,
// whose plain parameter reaches a name position, makes each literal passed for it a site at the call; a destructured
// parameter, a method on an object and a callback a helper receives are not followed.
//
// A selector or snapshot placeholder that resolves to one spec literal is read as that literal: a name the literal
// spells inside itself, or that is the literal whole, counts where the literal is written, and a name the literal is
// part of counts at the string, filled in. So a selector constant composed into a template still counts.
//
// Not read, each because no sound reading exists: a placeholder that resolves to no one spec literal, such as a
// production name or a call, leaves its name a binding; a helper parameter that reaches only a selector or snapshot
// reaches it inside a template, which the census does not evaluate; a `text=/…/` selector engine is a regex in a
// string, with no fixed boundary between pattern and text; an XPath selector is a second grammar the census does not
// parse; `includes`, `startsWith` or `endsWith` on a text read tests a fragment, and the classes judge whole names; a
// field's value (`fill`, `toHaveValue`, `inputValue`) is data, not a name; a literal passed to a production label
// function is that function's subject, not a name; and `aria-roledescription`, `aria-valuetext` and the fields of an
// `accessibility.snapshot()` result describe a role or a value, not the name the classes judge.
//
// Seen but not judged, because text alone cannot tell a production name from test text in them, and each may hold a
// name production renders: `unresolved` holds a name built with no fixed words (`Increase Image count` from a
// verb-and-subject template), which neither a literal nor a template fit finds; `unresolved-template` holds a template
// whose words come from constants or are short words several files spell; `no-words` holds a grammar joined by hand from
// imported constants, whose joining words and order the test types. A sample of 25 sites per class read 8, 16 and 6 such
// names; the census output prints each class's live count.
//
// Beside the sites, the census lists oracle candidates: a call to a production label function whose name varies,
// written where an assertion reads a name (a matcher's name argument, a compared text read, or a locator's name or
// text filter inside the `expect` subject, directly or through a spec constant), or in a spec constant one of those
// reads. `branching` functions return text and branch or return text more than once; `template` functions return one
// template that splices in an argument. Each row is a candidate for a reader to judge, not a verdict: a locator that
// finds a control by such a name is listed too. The function is matched by its exported name. A candidate a row of
// `tooling/src/label-census/judged-oracles.ts` covers carries that row's reason; that file states the key and the rule.
//
// A text, or a template whose every fixed word a story the spec mounts writes, is that story's. A text several
// production files hold is filed under the one in the spec's own feature, then one in a feature the spec imports
// from, then the first in path order.
//
// The class is a judgement on text alone, so `exported` means "a production .ts module exports this exact string and
// no other production file spells it", not "the component under test renders that export". A rewrite still reads
// the component before it trusts the class. A site in a home class that is not a name production renders for the
// targeted control, or that pins a composed name on purpose, moves to `judged` through a row of
// `tooling/src/label-census/judged-sites.ts`; that file states the key, the closed reasons and the rule.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { z } from "zod";
import { execNicedSync } from "../floor/process/proc.ts";
import { SHOWCASE_BUNDLES } from "../floor/shared-facts/plugin-surface.ts";
import type { OracleJudgement } from "./judged-oracles.ts";
import { JUDGED_ORACLES } from "./judged-oracles.ts";
import type { SiteJudgement, SiteReason } from "./judged-sites.ts";
import { JUDGED_SITES, SITE_REASONS } from "./judged-sites.ts";

/** The text-target calls whose first argument is a name or visible text. */
const TEXT_CALLS = new Set([
  "getByText",
  "getByLabel",
  "getByPlaceholder",
  "getByTitle",
  "getByAltText",
  "toHaveText",
  "toContainText",
  "toHaveAccessibleName",
  "toHaveAccessibleDescription",
  "toHaveTitle",
]);
const LOCATOR_OPTION_KEYS: ReadonlySet<string> = new Set(["name", "hasText", "hasNotText"]);
/** The calls whose options object carries a name or text filter, and the keys that hold it. */
const OPTION_CALLS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ...["getByRole", "filter", "locator"].map((call) => [call, LOCATOR_OPTION_KEYS] as const),
  ["selectOption", new Set(["label"])],
]);
/** The attributes whose asserted value is a name or visible text: `toHaveAttribute(<attribute>, <text>)`. */
const NAME_ATTRIBUTES = new Set(["aria-label", "aria-description", "title", "placeholder", "alt"]);
// The reads whose result is an element's text, and the string methods a spec shapes that text with before comparing.
const TEXT_READS = new Set(["textContent", "innerText", "allTextContents", "allInnerTexts"]);
const DOM_TEXT_PROPERTIES = new Set(["textContent", "innerText"]);
const TEXT_SHAPERS = new Set(["trim", "trimStart", "trimEnd", "toLowerCase", "toUpperCase"]);
const EXPECT_MODIFIERS = new Set(["not", "resolves"]);
const COMPARE_MATCHERS = new Set(["toBe", "toEqual", "toStrictEqual", "toContain", "toMatch"]);
const EQUALITY_TOKENS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);
// The calls whose first argument is a CSS or Playwright selector.
const SELECTOR_CALLS = new Set(["locator", "waitForSelector", "$", "$$", "$eval", "$$eval", "querySelector", "querySelectorAll", "closest", "matches"]);
const TEXT_PSEUDO = /:(has-text|text|text-is)\((["'])(.*?)\2\)/gu;
const NAME_ATTRIBUTE_SELECTOR = /\[(aria-label|aria-description|title|placeholder|alt)\s*[~|^$*]?=\s*(["'])(.*?)\2\s*[is]?\]/gu;
// A snapshot node `- button "Save"`, and its text content `- paragraph: Saved` or `- text: Saved`.
const SNAPSHOT_NAME = /^[ \t]*-[ \t]+[a-z]+[ \t]+"((?:[^"\\]|\\.)*)"/gmu;
const SNAPSHOT_CONTENT = /^[ \t]*-[ \t]+[a-z]+(?:[ \t]+"(?:[^"\\]|\\.)*")?(?:[ \t]+\[[^\]]*\])*:[ \t]+(\S.*)$/gmu;
const HOLE = "\u0000";
// Private-use characters that bracket a resolved placeholder's index inside a selector or snapshot string.
const MARK_OPEN = "\uE000";
const MARK_CLOSE = "\uE001";
const MARKS = /\uE000(\d+)\uE001/gu;
const WHOLE_MARK = /^\uE000(\d+)\uE001$/u;

/** The trees the census reads, and the production roots it classifies against. */
export const CENSUS_TEST_ROOTS = ["tests/client", "tests/e2e", "tests/ui"] as const;
// Plain git pathspecs: `*` crosses directories, so one pattern also takes a file directly under the root.
const PRODUCTION_GLOBS = ["packages/*/src/*.ts", "packages/*/src/*.tsx"] as const;
const GUEST_ROOT = "packages/showcase-plugins/";
// The packages that render a name; a server, contracts or content template writes logs, paths and queries.
const RENDERER_ROOTS = ["packages/client/", "packages/ui/"] as const;
// Guest bundles build their markup as one string, so the text between tags is read from each string and template piece.
const GUEST_GLOBS = [`${SHOWCASE_BUNDLES}*.ts`] as const;
// Run over a decoded string piece, never over source text: a comparison such as `a > b && c < d` is no markup.
const MARKUP_TEXT = />([^<>{}$]+)</gu;
// Test files whose strings are the test's own content: stories, fixtures, the corpus and shared support.
const AUTHORED_FILE = /^tests\/support\/|\/_[^/]*stories|stories\.|fixture|corpus|_surface-scenarios/u;
// The testkit package, whose export map turns an `@orb/testkit/*` specifier into a test file.
const TESTKIT_ROOT = "tests/support";
// An import specifier that names a client feature's module, `#client/features/chat/lib/x.ts` or a relative path into it.
const IMPORTED_FEATURE = /^.*features\/([^/]+)\//u;
// A relative import of a stories module that sits beside the spec.
const STORIES_IMPORT = /^\.{1,2}\/.*stories.*\.tsx$/u;
// A story named by its mount path, `tests/client/.../_row-stories/RowStory`: the module is the path before the story.
const STORY_PATH = /^(tests\/.*stories)\/[A-Za-z]+$/u;
// A fragment shorter than this matches too much prose to name a home by substring.
const MIN_SUBSTRING_PIECE = 6;
// The tracked-file list of the whole tree outgrows execFileSync's default buffer.
const GIT_LIST_MAX_BUFFER = 67_108_864;

/**
 * What a site's text is, by where production keeps it, and whether 1426's count holds it ({@link HOME_CLASSES}: the
 * sites where production keeps the text and the test types it anyway).
 * `exported` (counted): one or more production `.ts` modules export it and no other production file spells it.
 * `exported-also-inline` (counted): exported, and also spelled inline elsewhere in production; the inline spelling moves
 *   onto the export.
 * `export-out-of-reach` (counted): a `tests/ui` site whose only export is outside `@orb/ui`, which that tree cannot import.
 * `inline` (counted): production spells it with no export.
 * `inline-template` (counted): production spells every fixed word of the template or pattern with no export, so it is a
 *   composed name typed by hand.
 * `inline-also-authored` (counted): production spells it and a story or fixture authors it too; production's spelling
 *   still has to be read before the story's can be trusted.
 * `composed` (counted): no file spells it whole, and an untagged `packages/client` or `packages/ui` template with at
 *   least six fixed letters fits it in order around filled holes, as `Back to ${label}` composes "Back to Chats". A fit
 *   names candidates, not the renderer: a hole takes any text, so `Remove ${name}` fits every text after "Remove ", and
 *   a template that only builds a key or a class name counts as much as one that renders. A false fit is judged.
 * `judged` (not counted): it held a counted class, and a row of `judged-sites.ts` records why it is no name the test
 *   should take from production, or why it pins one on purpose; the row carries that class and its reason in `judged`.
 * `authored` (not counted): only a story, fixture or corpus file spells it, so the test's own content owns it.
 * `guest` (not counted): only guest plugin markup spells it, so the guest owns it.
 * `unresolved` (not counted, may hold a production name): no production or test file spells it, and no production
 *   template with fixed letters composes it; a name built with no fixed words lands here (see "Seen but not judged").
 * `unresolved-template` (not counted, may hold a production name): no production file spells every fixed word, or its
 *   only words are short ones several files spell; a template whose words come from constants lands here.
 * `no-words` (not counted, may hold a production name): a computed name with no fixed word in it; a grammar joined by
 *   hand from imported constants lands here.
 * `non-word` (not counted): a literal with fewer than two letters in a row, such as a count or an empty string, which
 *   names nothing.
 */
export const CENSUS_CLASSES = [
  "exported",
  "exported-also-inline",
  "export-out-of-reach",
  "inline",
  "inline-template",
  "inline-also-authored",
  "judged",
  "authored",
  "guest",
  "composed",
  "unresolved",
  "unresolved-template",
  "no-words",
  "non-word",
] as const;
export type CensusClass = (typeof CENSUS_CLASSES)[number];

/** The classes that say production keeps the text and the test types it anyway: the sites 1426's done line counts.
 *  `inline-template` and `composed` count too: each is a name production composes, typed by hand, until a judged row
 *  says it is a literal pin, a false fit, a fragment or no name at all. */
export const HOME_CLASSES = [
  "exported",
  "exported-also-inline",
  "export-out-of-reach",
  "inline",
  "inline-template",
  "inline-also-authored",
  "composed",
] as const satisfies readonly CensusClass[];
export type HomeClass = (typeof HOME_CLASSES)[number];
const isHomeClass = (cls: CensusClass): cls is HomeClass => HOME_CLASSES.some((home) => home === cls);

/** How an oracle candidate's label function varies: by a branch, or by the value one template splices in. */
export const ORACLE_KINDS = ["branching", "template"] as const;
export type OracleKind = (typeof ORACLE_KINDS)[number];

export interface CensusSource {
  readonly path: string;
  readonly text: string;
}

export interface NameSite {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  /** The site's source text, quotes included. */
  readonly text: string;
  /** The name a selector or an aria snapshot spells inside the site's text, when the site is one of those. */
  readonly value?: string;
  /** The case the site's text is written in, as {@link enclosingScope} names it. */
  readonly scope: string;
}

export interface CensusRow extends NameSite {
  readonly class: CensusClass;
  /** The production feature that owns the text, or the test directory when production does not. */
  readonly feature: string;
  /** The production files that export or spell it, sorted. */
  readonly homes: readonly string[];
  /** Set on a `judged` row: the home class it held and the reason its judgement records. */
  readonly judged?: { readonly from: HomeClass; readonly reason: SiteReason };
}

const parse = ({ path, text }: CensusSource): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isPropertyAccessExpression(callee)) {
    return callee.name.text;
  }
  return ts.isIdentifier(callee) ? callee.text : undefined;
}

function isNameExpression(node: ts.Expression): boolean {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isRegularExpressionLiteral(node)) {
    return true;
  }
  if (ts.isNewExpression(node)) {
    return ts.isIdentifier(node.expression) && node.expression.text === "RegExp";
  }
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && (isNameExpression(node.left) || isNameExpression(node.right));
}

// The values an argument can take where it meets the locator: each arm of a conditional or a fallback.
function arms(node: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return arms(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...arms(node.whenTrue), ...arms(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    return [...arms(node.left), ...arms(node.right)];
  }
  return [node];
}

// The name and text filters of an options argument, each arm of a conditional options object included.
function optionValues(argument: ts.Expression, keys: ReadonlySet<string>): ts.Expression[] {
  return arms(argument)
    .filter((options) => ts.isObjectLiteralExpression(options))
    .flatMap((options) => options.properties.filter((property) => ts.isPropertyAssignment(property)))
    .filter((property) => ts.isIdentifier(property.name) && keys.has(property.name.text))
    .map((property) => property.initializer);
}

// The asserted value of `toHaveAttribute(<name attribute>, <text>)`.
function attributeValue(name: string, call: ts.CallExpression): ts.Expression[] {
  const [attribute, value] = call.arguments;
  return name === "toHaveAttribute" &&
    attribute !== undefined &&
    ts.isStringLiteralLike(attribute) &&
    NAME_ATTRIBUTES.has(attribute.text) &&
    value !== undefined
    ? [value]
    : [];
}

// The expressions of one call that hold a name, before they are split into arms.
function nameArguments(call: ts.CallExpression): ts.Expression[] {
  const name = calleeName(call);
  if (name === undefined) {
    return [];
  }
  const text = TEXT_CALLS.has(name) ? call.arguments.slice(0, 1) : [];
  const keys = OPTION_CALLS.get(name);
  const options = keys === undefined ? [] : call.arguments.flatMap((argument) => optionValues(argument, keys));
  return [...text, ...options, ...attributeValue(name, call), ...comparedValues(call)];
}

const unwrapped = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)
    ? unwrapped(node.expression)
    : node;

// A read of an element's text or name: `textContent()`, `allTextContents()`, `getAttribute("aria-label")`, a DOM node's
// `textContent`, each through any `trim` or case change.
function readsText(node: ts.Expression): boolean {
  const read = unwrapped(node);
  if (ts.isPropertyAccessExpression(read)) {
    return DOM_TEXT_PROPERTIES.has(read.name.text);
  }
  if (!(ts.isCallExpression(read) && ts.isPropertyAccessExpression(read.expression))) {
    return false;
  }
  const method = read.expression.name.text;
  if (TEXT_SHAPERS.has(method)) {
    return readsText(read.expression.expression);
  }
  const [attribute] = read.arguments;
  return (
    TEXT_READS.has(method) || (method === "getAttribute" && attribute !== undefined && ts.isStringLiteralLike(attribute) && NAME_ATTRIBUTES.has(attribute.text))
  );
}

// What an `expect` chain asserts on: `expect(x)`, `expect.soft(x)`, the value `expect.poll(() => x)` reads, through any
// `.not` or `.resolves`; a `.rejects` matcher reads the rejection, not the text. `undefined` when the call is no matcher of an `expect` chain.
function expectSubject(call: ts.CallExpression): ts.Expression | undefined {
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }
  let receiver = call.expression.expression;
  while (ts.isPropertyAccessExpression(receiver) && EXPECT_MODIFIERS.has(receiver.name.text)) {
    receiver = receiver.expression;
  }
  if (!ts.isCallExpression(receiver)) {
    return undefined;
  }
  const head = receiver.expression;
  const [first] = receiver.arguments;
  if (ts.isIdentifier(head) && head.text === "expect") {
    return first;
  }
  if (!(ts.isPropertyAccessExpression(head) && ts.isIdentifier(head.expression) && head.expression.text === "expect")) {
    return undefined;
  }
  if (head.name.text === "poll" && first !== undefined && (ts.isArrowFunction(first) || ts.isFunctionExpression(first))) {
    return returnedValue(first);
  }
  return head.name.text === "soft" ? first : undefined;
}

// The one value a callback returns: its expression body, or a block whose only statement returns.
function returnedValue(callback: ts.ArrowFunction | ts.FunctionExpression): ts.Expression | undefined {
  if (!ts.isBlock(callback.body)) {
    return callback.body;
  }
  const [only] = callback.body.statements;
  return callback.body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only) ? only.expression : undefined;
}

// The expected value of `expect(<text read>).toBe(<text>)` and its siblings.
function comparedValues(call: ts.CallExpression): ts.Expression[] {
  const subject = expectSubject(call);
  const matcher = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : "";
  return subject !== undefined && COMPARE_MATCHERS.has(matcher) && readsText(subject) ? call.arguments.slice(0, 1) : [];
}

// The other side of `<text read> === <text>`, `!==`, `==` or `!=`.
function equatedValue(node: ts.BinaryExpression): ts.Expression[] {
  if (!EQUALITY_TOKENS.has(node.operatorToken.kind)) {
    return [];
  }
  if (readsText(node.left)) {
    return [node.right];
  }
  return readsText(node.right) ? [node.left] : [];
}

// The selector strings of one call: the first argument of `locator`, `waitForSelector`, `querySelector` and the rest.
function selectorArguments(call: ts.CallExpression): ts.Expression[] {
  const name = calleeName(call);
  return name !== undefined && SELECTOR_CALLS.has(name) ? call.arguments.slice(0, 1) : [];
}

// The aria snapshot a `toMatchAriaSnapshot` matcher compares against.
function snapshotArguments(call: ts.CallExpression): ts.Expression[] {
  return calleeName(call) === "toMatchAriaSnapshot" && expectSubject(call) !== undefined ? call.arguments.slice(0, 1) : [];
}

/** The names a selector string spells: a `text=` engine value, a `:has-text`, `:text` or `:text-is` argument, and the value of a name attribute selector. */
export function selectorValues(selector: string): string[] {
  const engines = selector
    .split(">>")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("text=") && !part.startsWith("text=/"))
    .map((part) => unquoted(part.slice("text=".length)));
  const pseudo = [...selector.matchAll(TEXT_PSEUDO)].map(([, , , text = ""]) => text);
  const attributes = [...selector.matchAll(NAME_ATTRIBUTE_SELECTOR)].map(([, , , text = ""]) => text);
  return [...engines, ...pseudo, ...attributes].filter((value) => value !== "" && !value.includes(HOLE));
}

/** The names an aria snapshot spells: each node's quoted name and each `text:` or role-content value. */
export function snapshotValues(snapshot: string): string[] {
  const quoted = [...snapshot.matchAll(SNAPSHOT_NAME)].map(([, name = ""]) => name);
  const content = [...snapshot.matchAll(SNAPSHOT_CONTENT)].map(([, text = ""]) => unquoted(text.trim())).filter((text) => !text.startsWith("/"));
  return [...quoted, ...content].filter((value) => value !== "" && !value.includes(HOLE));
}

const unquoted = (text: string): string => /^(["'])(.*)\1$/u.exec(text)?.[2] ?? text;

/** Reads a test file a spec imports; `undefined` when it is not a tracked test file. */
export type TestFileReader = (path: string) => CensusSource | undefined;

/** A bare specifier that names a test file, such as `@orb/testkit/ct`, and the path it resolves to. */
export type TestAliases = ReadonlyMap<string, string>;

// One parsed test file and its declarations: the value each const declares, and the `for…of` lists a loop variable walks.
interface ParsedTest {
  readonly source: CensusSource;
  readonly file: ts.SourceFile;
  /** name → its one declaration; a name declared twice in the file is shadowed somewhere and stays unresolved. */
  readonly declared: ReadonlyMap<string, ts.VariableDeclaration | null>;
  /** local or re-exported name → the test module and the name it exports. */
  readonly imported: ReadonlyMap<string, { readonly from: string; readonly name: string }>;
  /** The test modules an `export *` passes on. */
  readonly starFrom: readonly string[];
  /** name → the one function it declares, by a function declaration or a const holding an arrow or function. */
  readonly functions: ReadonlyMap<string, HelperFunction | null>;
}

type HelperFunction = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

// The function a declaration names, when it names one.
function declaredFunction(node: ts.Node): [string, HelperFunction] | undefined {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
    return [node.name.text, node];
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
    const value = node.initializer;
    return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? [node.name.text, value] : undefined;
  }
  return undefined;
}

// The test file a module specifier names, or undefined for a production package or path.
function testModuleOf(specifier: ts.Expression | undefined, path: string, aliases: TestAliases): string | undefined {
  if (specifier === undefined || !ts.isStringLiteral(specifier)) {
    return undefined;
  }
  return specifier.text.startsWith(".") ? join(dirname(path), specifier.text) : aliases.get(specifier.text);
}

// Named bindings an import or a re-export carries: local or exported name → the name the module exports.
function namedBindings(statement: ts.Statement): readonly ts.ImportOrExportSpecifier[] {
  if (ts.isImportDeclaration(statement)) {
    const bindings = statement.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : [];
  }
  return ts.isExportDeclaration(statement) && statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)
    ? statement.exportClause.elements
    : [];
}

function parsedTest(source: CensusSource, aliases: TestAliases): ParsedTest {
  const file = parse(source);
  const declared = new Map<string, ts.VariableDeclaration | null>();
  const imported = new Map<string, { readonly from: string; readonly name: string }>();
  const starFrom: string[] = [];
  const functions = new Map<string, HelperFunction | null>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      declared.set(node.name.text, declared.has(node.name.text) ? null : node);
    }
    const helper = declaredFunction(node);
    if (helper !== undefined) {
      functions.set(helper[0], functions.has(helper[0]) ? null : helper[1]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  for (const statement of file.statements) {
    const from =
      ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) ? testModuleOf(statement.moduleSpecifier, source.path, aliases) : undefined;
    if (from === undefined) {
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause === undefined) {
      starFrom.push(from);
    }
    for (const element of namedBindings(statement)) {
      imported.set(element.name.text, { from, name: (element.propertyName ?? element.name).text });
    }
  }
  return { source, file, declared, imported, starFrom, functions };
}

// A name expression and the file it is written in.
interface Located {
  readonly at: ParsedTest;
  readonly node: ts.Expression;
  /** Set when the node is a selector or snapshot and this is one name it spells. */
  readonly value?: string;
}

// The plain name positions of a call or a comparison: a text locator, an option, an asserted attribute or text read.
function plainPositions(node: ts.Node): ts.Expression[] {
  if (ts.isCallExpression(node)) {
    return nameArguments(node);
  }
  return ts.isBinaryExpression(node) ? equatedValue(node) : [];
}

// Resolves spec-local constants to the text they hold, so a literal reaches the census at its declaration.
class NameResolver {
  readonly #read: TestFileReader;
  readonly #aliases: TestAliases;
  readonly #parsed = new Map<string, ParsedTest | undefined>();
  // Declarations and `path\nname` imports one top-level resolve has entered, so a cycle ends. Cleared after each
  // top-level resolve: a constant a second position reads must resolve again, or a selector would lose its value.
  readonly #seen = new Set<ts.Node>();
  readonly #followed = new Set<string>();
  #depth = 0;
  readonly #flowing = new Map<HelperFunction, ReadonlySet<number>>();

  constructor(read: TestFileReader, aliases: TestAliases) {
    this.#read = read;
    this.#aliases = aliases;
  }

  parsed(path: string): ParsedTest | undefined {
    return this.#parsed.getOrInsertComputed(path, () => {
      const source = this.#read(path);
      return source === undefined ? undefined : parsedTest(source, this.#aliases);
    });
  }

  // Every name expression an argument can hold: its arms, the elements of a list, and what a local constant declares.
  resolve(node: ts.Expression, at: ParsedTest): Located[] {
    this.#depth += 1;
    try {
      return arms(node).flatMap((arm) => this.#resolveArm(arm, at));
    } finally {
      this.#depth -= 1;
      if (this.#depth === 0) {
        this.#seen.clear();
        this.#followed.clear();
      }
    }
  }

  #resolveArm(arm: ts.Expression, at: ParsedTest): Located[] {
    if (isNameExpression(arm)) {
      return [{ at, node: arm }];
    }
    if (ts.isArrayLiteralExpression(arm)) {
      return arm.elements.flatMap((element) => this.resolve(ts.isSpreadElement(element) ? element.expression : element, at));
    }
    if (ts.isIdentifier(arm)) {
      return this.#declaredValue(arm.text, at).flatMap(({ at: home, node }) => this.resolve(node, home));
    }
    if (ts.isPropertyAccessExpression(arm) || ts.isElementAccessExpression(arm)) {
      return this.#memberValue(arm, at);
    }
    return [];
  }

  // What a name declares: a const's initializer, the list a `for…of` variable walks, or an export of a test module.
  #declaredValue(name: string, at: ParsedTest): Located[] {
    const declaration = at.declared.get(name);
    if (declaration === undefined) {
      return this.#importedValue(name, at);
    }
    if (declaration === null || this.#seen.has(declaration)) {
      return [];
    }
    this.#seen.add(declaration);
    const loop = declaration.parent.parent;
    if (ts.isForOfStatement(loop)) {
      return [{ at, node: loop.expression }];
    }
    return declaration.initializer === undefined ? [] : [{ at, node: declaration.initializer }];
  }

  // A name the file imports or re-exports by name, else the first `export *` module that declares it.
  #importedValue(name: string, at: ParsedTest): Located[] {
    const key = `${at.source.path}\n${name}`;
    if (this.#followed.has(key)) {
      return [];
    }
    this.#followed.add(key);
    const link = at.imported.get(name);
    const links = link === undefined ? at.starFrom.map((from) => ({ from, name })) : [link];
    for (const { from, name: exported } of links) {
      const home = this.parsed(from);
      const found = home === undefined ? [] : this.#declaredValue(exported, home);
      if (found.length > 0) {
        return found;
      }
    }
    return [];
  }

  /** The arguments of a call to a test helper that hands them on to a name position. */
  helperArguments(call: ts.CallExpression, at: ParsedTest): ts.Expression[] {
    const target = ts.isIdentifier(call.expression) ? this.#helperNamed(call.expression.text, at) : undefined;
    if (target === undefined) {
      return [];
    }
    const flowing = this.#flowingParameters(target.helper, target.at);
    return call.arguments.filter((_, position) => flowing.has(position));
  }

  // The helper a name calls: one the file declares, else one a test module it imports by name declares.
  #helperNamed(name: string, at: ParsedTest): { readonly helper: HelperFunction; readonly at: ParsedTest } | undefined {
    const local = at.functions.get(name);
    if (local !== undefined) {
      return local === null ? undefined : { helper: local, at };
    }
    const link = at.imported.get(name);
    const home = link === undefined ? undefined : this.parsed(link.from);
    const imported = link === undefined ? undefined : home?.functions.get(link.name);
    return imported === undefined || imported === null || home === undefined ? undefined : { helper: imported, at: home };
  }

  // The positions of a helper's plain parameters that reach a name position in its body, directly or through another
  // helper it calls. A destructured parameter is not followed.
  #flowingParameters(helper: HelperFunction, at: ParsedTest): ReadonlySet<number> {
    const known = this.#flowing.get(helper);
    if (known !== undefined) {
      return known;
    }
    const flowing = new Set<number>();
    // Set before the walk, so a helper that calls itself reads what is known so far instead of recursing.
    this.#flowing.set(helper, flowing);
    const names = helper.parameters.map((parameter) => (ts.isIdentifier(parameter.name) ? parameter.name.text : undefined));
    const positions = (argument: ts.Expression): number[] =>
      arms(argument)
        .map((arm) => (ts.isIdentifier(arm) ? names.indexOf(arm.text) : -1))
        .filter((position) => position >= 0);
    const visit = (node: ts.Node): void => {
      const reached = [...plainPositions(node), ...(ts.isCallExpression(node) ? this.helperArguments(node, at) : [])];
      for (const position of reached.flatMap(positions)) {
        flowing.add(position);
      }
      ts.forEachChild(node, visit);
    };
    visit(helper.body ?? helper);
    return flowing;
  }

  // `LABELS.key` or `LABELS["key"]` of a local object literal, or any element of a local list.
  #memberValue(member: ts.PropertyAccessExpression | ts.ElementAccessExpression, at: ParsedTest): Located[] {
    const key = memberKey(member);
    const holders = ts.isIdentifier(member.expression) ? this.#declaredValue(member.expression.text, at) : [];
    return holders.flatMap(({ at: home, node }) =>
      arms(node).flatMap((holder) => {
        if (ts.isArrayLiteralExpression(holder)) {
          return this.resolve(holder, home);
        }
        if (!ts.isObjectLiteralExpression(holder) || key === undefined) {
          return [];
        }
        return holder.properties
          .filter((property) => ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === key)
          .flatMap((property) => (ts.isPropertyAssignment(property) ? this.resolve(property.initializer, home) : []));
      }),
    );
  }
}

const NO_TEST_FILES: TestFileReader = () => undefined;

// The property a member read names, when it names one by a literal.
function memberKey(member: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(member)) {
    return member.name.text;
  }
  return ts.isStringLiteralLike(member.argumentExpression) ? member.argumentExpression.text : undefined;
}

function siteOf({ at, node, value }: Located): NameSite {
  const position = at.file.getLineAndCharacterOfPosition(node.getStart(at.file));
  const site = {
    file: at.source.path,
    line: position.line + 1,
    column: position.character + 1,
    text: node.getText(at.file),
    scope: enclosingScope(node, at.file),
  };
  return value === undefined ? site : { ...site, value };
}

// A selector or snapshot's text with each placeholder that resolves to one spec literal marked by its index, and every
// other placeholder as a HOLE, so a name spliced from a binding can be told apart.
function markedText(node: ts.Expression, at: ParsedTest, resolver: NameResolver): { text: string; literals: Located[] } | undefined {
  if (ts.isStringLiteralLike(node)) {
    return { text: node.text, literals: [] };
  }
  if (!ts.isTemplateExpression(node)) {
    return undefined;
  }
  const literals: Located[] = [];
  const holes = node.templateSpans.map((span) => {
    const [only, ...rest] = resolver.resolve(span.expression, at);
    if (only === undefined || rest.length > 0 || !ts.isStringLiteralLike(only.node)) {
      return HOLE;
    }
    literals.push(only);
    return `${MARK_OPEN}${String(literals.length - 1)}${MARK_CLOSE}`;
  });
  return { text: [node.head.text, ...node.templateSpans.map((span, position) => `${holes[position] ?? HOLE}${span.literal.text}`)].join(""), literals };
}

// Each name a selector or snapshot string spells. A name that is one spec literal whole counts where that literal is
// written, as a plain site; any other counts at the string, its marked placeholders filled in.
function spelledValues(located: readonly Located[], read: (text: string) => string[], resolver: NameResolver): Located[] {
  return located.flatMap((site) => {
    const marked = markedText(site.node, site.at, resolver);
    if (marked === undefined) {
      return [];
    }
    const literalAt = (position: string | undefined): Located | undefined => marked.literals[Number(position)];
    // A placeholder literal that is a selector fragment of its own spells its names inside itself.
    const inside = marked.literals.flatMap((literal) =>
      ts.isStringLiteralLike(literal.node) ? read(literal.node.text).map((value) => ({ ...literal, value })) : [],
    );
    return [
      ...inside,
      ...read(marked.text).map((value) => {
        const whole = literalAt(WHOLE_MARK.exec(value)?.[1]);
        if (whole !== undefined) {
          return whole;
        }
        const filled = value.replaceAll(MARKS, (_, position: string) => {
          const literal = literalAt(position)?.node;
          return literal !== undefined && ts.isStringLiteralLike(literal) ? literal.text : HOLE;
        });
        return { ...site, value: filled };
      }),
    ];
  });
}

/**
 * Every hand-written name site one test file reaches, in source order. A constant the spec declares, or imports from a
 * test file by a relative path, is followed to its literal and counted where that literal is written, so a site can
 * sit in another file and two specs can reach one site.
 */
export function nameSites(source: CensusSource, read: TestFileReader = NO_TEST_FILES, aliases: TestAliases = new Map()): NameSite[] {
  const resolver = new NameResolver((path) => (path === source.path ? source : read(path)), aliases);
  const at = resolver.parsed(source.path);
  if (at === undefined) {
    return [];
  }
  const found: Located[] = [];
  const resolveAll = (expressions: readonly ts.Expression[]): Located[] => expressions.flatMap((expression) => resolver.resolve(expression, at));
  const visit = (node: ts.Node): void => {
    found.push(...resolveAll([...plainPositions(node), ...(ts.isCallExpression(node) ? resolver.helperArguments(node, at) : [])]));
    if (ts.isCallExpression(node)) {
      found.push(
        ...spelledValues(resolveAll(selectorArguments(node)), selectorValues, resolver),
        ...spelledValues(resolveAll(snapshotArguments(node)), snapshotValues, resolver),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(at.file);
  const unique = new Map(
    found.map((located) => [`${located.at.source.path}\n${String(located.node.getStart(located.at.file))}\n${located.value ?? ""}`, located]),
  );
  return [...unique.values()].map(siteOf);
}

/** Where production keeps its strings. */
export interface ProductionIndex {
  /** value → the `.ts` modules that export it from a top-level constant or return it from an exported function. */
  readonly exported: ReadonlyMap<string, ReadonlySet<string>>;
  /** value → every production file that spells it as a literal, JSX text or template fragment. */
  readonly spelled: ReadonlyMap<string, ReadonlySet<string>>;
  /** A template fragment without its edge spaces → the files whose templates hold it, for a computed name's fixed words. */
  readonly fragments: ReadonlyMap<string, ReadonlySet<string>>;
  /** A production template's whole text as an anchored pattern, each hole any text, and the files that write it. */
  readonly templates: readonly { readonly pattern: RegExp; readonly homes: ReadonlySet<string> }[];
  /** An exported label function whose name varies → how it varies, and the files that export a function by that name. */
  readonly labelFunctions: ReadonlyMap<string, { readonly kind: OracleKind; readonly homes: ReadonlySet<string> }>;
  readonly texts: readonly CensusSource[];
}

const hasExport = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

function addTo(map: Map<string, Set<string>>, value: string, file: string): void {
  map.getOrInsertComputed(value, () => new Set()).add(file);
}

const jsxText = (node: ts.JsxText): string => node.text.replaceAll(/\s+/gu, " ").trim();

// Every string a file spells: literals, JSX text, template fragments, and the text between a guest's markup tags.
function spellings(source: CensusSource, file: ts.SourceFile): string[] {
  const found: string[] = [];
  const guest = source.path.startsWith(GUEST_ROOT);
  const spell = (text: string): void => {
    found.push(text);
    if (guest) {
      found.push(...[...text.matchAll(MARKUP_TEXT)].map(([, inner = ""]) => inner.trim()));
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      spell(node.text);
    } else if (ts.isJsxText(node)) {
      found.push(jsxText(node));
    } else if (ts.isTemplateExpression(node)) {
      for (const piece of [node.head.text, ...node.templateSpans.map((span) => span.literal.text)]) {
        spell(piece);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.filter((value) => value !== "");
}

// Every string a `.ts` module's exported constants and functions hold.
function exportedValues(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of file.statements) {
    if ((ts.isVariableStatement(statement) || ts.isFunctionDeclaration(statement)) && hasExport(statement)) {
      visit(statement);
    }
  }
  return found;
}

// The fixed text of every template a file writes, each piece trimmed: `Add ${n} to this chat` holds "Add" and "to this chat".
function templateFragments(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) {
      found.push(node.head.text.trim(), ...node.templateSpans.map((span) => span.literal.text.trim()));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.filter((value) => value !== "");
}

// Each untagged template a renderer file writes, as an anchored pattern source. A tagged template is a query or style,
// not text. A template with fewer fixed letters than a short piece composes mostly from its holes, so `${n} ref${s}` or
// `${slug}.png` would fit unrelated prose, and is left out.
function templatePatterns(path: string, file: ts.SourceFile): string[] {
  const found: string[] = [];
  if (!RENDERER_ROOTS.some((root) => path.startsWith(root))) {
    return found;
  }
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent)) {
      const pieces = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      if (pieces.join("").replaceAll(/[^A-Za-z]/gu, "").length >= MIN_SUBSTRING_PIECE) {
        found.push(`^${pieces.map((piece) => RegExp.escape(piece)).join(".+")}$`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const isFunctionLike = (node: ts.Node): node is HelperFunction => ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node);

const isText = (node: ts.Expression): boolean => arms(node).some((arm) => ts.isStringLiteralLike(arm) || ts.isTemplateExpression(arm));

// How a label function's name varies: `branching` when it returns text and branches (a conditional, an `if` or a
// `switch`) or returns text more than once; `template` when it returns one template that splices in a value and takes
// an argument. A function nested in its body is its own function and is not read.
function labelFunctionKind(fn: HelperFunction): OracleKind | undefined {
  if (fn.body === undefined) {
    return undefined;
  }
  const returned: ts.Expression[] = ts.isBlock(fn.body) ? [] : [fn.body];
  const branches: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunctionLike(node)) {
      return;
    }
    if (ts.isReturnStatement(node) && node.expression !== undefined) {
      returned.push(node.expression);
    }
    if (ts.isConditionalExpression(node) || ts.isIfStatement(node) || ts.isSwitchStatement(node)) {
      branches.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  const texts = returned.filter(isText);
  if (texts.length === 0) {
    return undefined;
  }
  if (branches.length > 0 || texts.length > 1) {
    return "branching";
  }
  return fn.parameters.length > 0 && texts.some((text) => arms(text).some((arm) => ts.isTemplateExpression(arm))) ? "template" : undefined;
}

// A module's exported label functions and how each one's name varies.
function labelFunctions(file: ts.SourceFile): [string, OracleKind][] {
  const kindOf = (name: string, fn: HelperFunction): [string, OracleKind][] => {
    const kind = labelFunctionKind(fn);
    return kind === undefined ? [] : [[name, kind]];
  };
  return file.statements.filter(hasExport).flatMap((statement) => {
    if (ts.isFunctionDeclaration(statement)) {
      return statement.name === undefined ? [] : kindOf(statement.name.text, statement);
    }
    if (!ts.isVariableStatement(statement)) {
      return [];
    }
    return statement.declarationList.declarations.flatMap((declaration) => {
      const named = declaredFunction(declaration);
      return named === undefined ? [] : kindOf(...named);
    });
  });
}

function addLabelFunctions(functions: Map<string, { kind: OracleKind; homes: Set<string> }>, path: string, file: ts.SourceFile): void {
  for (const [name, kind] of labelFunctions(file)) {
    const known = functions.getOrInsertComputed(name, () => ({ kind, homes: new Set() }));
    known.homes.add(path);
    // Two exports sharing a name are matched as one; a branching one makes the name branching.
    known.kind = known.kind === "branching" ? known.kind : kind;
  }
}

/** Index production sources: what each `.ts` module exports, and where every string is spelled. */
export function productionIndex(sources: readonly CensusSource[]): ProductionIndex {
  const exported = new Map<string, Set<string>>();
  const spelled = new Map<string, Set<string>>();
  const fragments = new Map<string, Set<string>>();
  const templates = new Map<string, Set<string>>();
  const functions = new Map<string, { kind: OracleKind; homes: Set<string> }>();
  for (const source of sources) {
    const file = parse(source);
    if (!source.path.startsWith(GUEST_ROOT)) {
      addLabelFunctions(functions, source.path, file);
    }
    for (const pattern of templatePatterns(source.path, file)) {
      addTo(templates, pattern, source.path);
    }
    for (const value of spellings(source, file)) {
      addTo(spelled, value, source.path);
    }
    for (const value of templateFragments(file)) {
      addTo(fragments, value, source.path);
    }
    if (source.path.endsWith(".ts")) {
      for (const value of exportedValues(file)) {
        addTo(exported, value, source.path);
      }
    }
  }
  return {
    exported,
    spelled,
    fragments,
    templates: [...templates].map(([pattern, homes]) => ({ pattern: new RegExp(pattern, "su"), homes })),
    labelFunctions: functions,
    texts: sources,
  };
}

/** The fixed words of a computed name: template text, regex text outside its operators, and concatenated strings. */
export function fixedWords(text: string): string[] {
  const hole = "\u0000";
  const stripped = text
    .replaceAll(/\$\{[^}]*\}/gu, hole)
    .replaceAll(/\\[dswbDSWB]|\\u\{?[0-9a-fA-F]+\}?/gu, hole)
    .replaceAll(/[\^$()|?*+.[\]{}]/gu, hole)
    .replaceAll(/\\(.)/gu, "$1");
  const quoted = [...stripped.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`|\/([^/]*)\/[a-z]*/gu)].map((match) => match[1] ?? match[2] ?? match[3] ?? match[4] ?? "");
  return (quoted.length > 0 ? quoted : [stripped])
    .flatMap((piece) => piece.split(hole))
    .map((piece) => piece.trim())
    .filter((piece) => /[A-Za-z]{3}/u.test(piece));
}

/** A plain literal's value, or undefined for a computed name. */
function literalValue(text: string): string | undefined {
  const node = ts.createSourceFile("value.ts", text, ts.ScriptTarget.Latest).statements[0];
  if (node !== undefined && ts.isExpressionStatement(node) && ts.isStringLiteralLike(node.expression)) {
    return node.expression.text;
  }
  return undefined;
}

/** The production feature a file belongs to: a client feature, a client or ui directory, or a package. */
export function productionFeature(path: string): string {
  return /^packages\/(client\/src\/features\/[^/]+|client\/src\/[^/]+|ui\/src\/[^/]+(?:\/[^/.]+)?|[^/]+)/u.exec(path)?.[1] ?? path;
}

/** The test directory a site belongs to when production owns none of its text. */
export function testFeature(path: string): string {
  return /^tests\/(client\/features\/[^/]+|client\/[^/]+|ui\/[^/]+|e2e(?:\/support)?)/u.exec(path)?.[1] ?? path;
}

/** The census evidence beside the production index: strings tests author, and what each test file mounts and imports. */
export interface TestEvidence {
  readonly authored: ReadonlySet<string>;
  /** test file → the client features it imports from. */
  readonly features?: ReadonlyMap<string, readonly string[]>;
  /** test file → the strings the stories it mounts author. */
  readonly mounted?: ReadonlyMap<string, ReadonlySet<string>>;
}

// Every string literal and JSX text a file spells.
function fileStrings(source: CensusSource): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      found.add(node.text);
    } else if (ts.isJsxText(node)) {
      found.add(jsxText(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return found;
}

/** Collect every string a story, fixture, corpus or support file spells. */
export function authoredStrings(sources: readonly CensusSource[]): Set<string> {
  return new Set(sources.filter((source) => AUTHORED_FILE.test(source.path)).flatMap((source) => [...fileStrings(source)]));
}

const sorted = (files: Iterable<string>): string[] => [...files].sort();

const CLIENT_FEATURE = /^packages\/client\/src\/features\/([^/]+)\//u;
const TEST_CLIENT_FEATURE = /^tests\/client\/features\/([^/]+)\//u;

// The home a row is filed under when several files hold its text: one in the test's own feature, then one in a feature
// the test imports from, then the first in path order.
function preferredFeature(homes: readonly string[], file: string, evidence: TestEvidence): string {
  const featureOf = (path: string): string | undefined => CLIENT_FEATURE.exec(path)?.[1];
  const own = TEST_CLIENT_FEATURE.exec(file)?.[1];
  const imported = evidence.features?.get(file) ?? [];
  const home =
    homes.find((path) => own !== undefined && featureOf(path) === own) ?? homes.find((path) => imported.includes(featureOf(path) ?? "")) ?? homes[0] ?? "";
  return productionFeature(home);
}

function classifyLiteral(site: NameSite, value: string, index: ProductionIndex, evidence: TestEvidence): CensusRow {
  if (!/[A-Za-z]{2}/u.test(value)) {
    return { ...site, class: "non-word", feature: testFeature(site.file), homes: [] };
  }
  // A story the test mounts wrote the text it locates, so the story is its home whatever production also spells.
  if (evidence.mounted?.get(site.file)?.has(value) === true) {
    return { ...site, class: "authored", feature: testFeature(site.file), homes: [] };
  }
  const spelledIn = sorted(index.spelled.get(value) ?? []);
  const owners = index.exported.get(value);
  if (owners !== undefined) {
    const homes = sorted(owners);
    const elsewhere = spelledIn.filter((file) => !(owners.has(file) || file.startsWith(GUEST_ROOT)));
    const feature = preferredFeature(homes, site.file, evidence);
    if (site.file.startsWith("tests/ui/") && homes.every((file) => !file.startsWith("packages/ui/"))) {
      return { ...site, class: "export-out-of-reach", feature, homes };
    }
    return { ...site, class: elsewhere.length > 0 ? "exported-also-inline" : "exported", feature, homes: [...homes, ...elsewhere] };
  }
  const inline = spelledIn.filter((file) => !file.startsWith(GUEST_ROOT));
  if (inline.length > 0) {
    return {
      ...site,
      class: evidence.authored.has(value) ? "inline-also-authored" : "inline",
      feature: preferredFeature(inline, site.file, evidence),
      homes: inline,
    };
  }
  if (spelledIn.length > 0) {
    return { ...site, class: "guest", feature: testFeature(site.file), homes: spelledIn };
  }
  if (evidence.authored.has(value)) {
    return { ...site, class: "authored", feature: testFeature(site.file), homes: [] };
  }
  const composers = sorted(index.templates.filter(({ pattern }) => pattern.test(value)).flatMap(({ homes }) => [...homes]));
  if (composers.length > 0) {
    const homes = [...new Set(composers)];
    return { ...site, class: "composed", feature: preferredFeature(homes, site.file, evidence), homes };
  }
  return { ...site, class: "unresolved", feature: testFeature(site.file), homes: [] };
}

// The production files that spell a fixed word: as a whole string or trimmed template fragment, or, for a long word,
// inside one.
function homesOfPiece(piece: string, index: ProductionIndex): Set<string> {
  const homes = new Set([...(index.spelled.get(piece) ?? []), ...(index.fragments.get(piece) ?? [])]);
  if (piece.length >= MIN_SUBSTRING_PIECE) {
    for (const [value, files] of index.spelled) {
      if (value.includes(piece)) {
        for (const file of files) {
          homes.add(file);
        }
      }
    }
  }
  return new Set([...homes].filter((file) => !file.startsWith(GUEST_ROOT)));
}

// A computed name's home is a file that spells every one of its fixed words; one word alone names no home.
function homesOfWords(words: readonly string[], index: ProductionIndex): string[] {
  const [first, ...rest] = words.map((word) => homesOfPiece(word, index));
  return sorted([...(first ?? [])].filter((file) => rest.every((homes) => homes.has(file))));
}

/** Classify one site against the production index. */
export function classifySite(site: NameSite, index: ProductionIndex, evidence: TestEvidence): CensusRow {
  const value = site.value ?? literalValue(site.text);
  if (value !== undefined) {
    return classifyLiteral(site, value, index, evidence);
  }
  const words = fixedWords(site.text);
  if (words.length === 0) {
    return { ...site, class: "no-words", feature: testFeature(site.file), homes: [] };
  }
  const mounted = evidence.mounted?.get(site.file);
  if (mounted !== undefined && words.every((word) => mounted.has(word))) {
    return { ...site, class: "authored", feature: testFeature(site.file), homes: [] };
  }
  const homes = homesOfWords(words, index);
  const ambiguous = homes.length > 1 && words.every((word) => word.length < MIN_SUBSTRING_PIECE);
  if (homes.length > 0 && !ambiguous) {
    return { ...site, class: "inline-template", feature: preferredFeature(homes, site.file, evidence), homes };
  }
  return { ...site, class: words.some((word) => evidence.authored.has(word)) ? "authored" : "unresolved-template", feature: testFeature(site.file), homes: [] };
}

const byPosition = <T extends NameSite>(rows: readonly T[]): T[] =>
  rows.toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);

/** A call to a production label function whose name varies, written where an assertion reads a name: a candidate for a
 *  reader to judge, not a verdict. */
export interface OracleRow extends NameSite {
  /** The function's exported name. */
  readonly function: string;
  readonly kind: OracleKind;
  /** The production feature that exports it. */
  readonly feature: string;
  /** The production files that export a function by that name, sorted. */
  readonly homes: readonly string[];
  /** The case the call sits in, as {@link enclosingScope} names it. */
  readonly scope: string;
  /** The reason a reader recorded that this candidate is not a defect; absent while it is unjudged. */
  readonly judged?: string;
}

const TEST_CALLEES: ReadonlySet<string> = new Set(["test", "it", "describe"]);
const MODULE_SCOPE = "(module)";

// A `test(...)`, `it(...)` or `describe(...)` call, bare or through a member such as `test.only` or `test.describe`.
function isCaseCall(call: ts.CallExpression): boolean {
  const callee = call.expression;
  const head = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
  return ts.isIdentifier(head) && TEST_CALLEES.has(head.text);
}

// The name a function-like node declares, through the const that holds an arrow or function expression.
function declaredName(node: ts.Node): string | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name !== undefined) {
    return node.name.getText();
  }
  return (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
    ? node.parent.name.text
    : undefined;
}

/** The case a call sits in: the title of the nearest enclosing `test`, `it` or `describe` call as written, else the name of
 *  the nearest named function, else `(module)`. A judgement keys on it with the file and the function, so it survives line drift. */
export function enclosingScope(node: ts.Node, file: ts.SourceFile): string {
  for (let at = node.parent; !ts.isSourceFile(at); at = at.parent) {
    const title = ts.isCallExpression(at) && isCaseCall(at) ? at.arguments[0] : undefined;
    if (title !== undefined && (ts.isStringLiteralLike(title) || ts.isTemplateExpression(title))) {
      return ts.isStringLiteralLike(title) ? title.text : title.getText(file).slice(1, -1);
    }
    const name = declaredName(at);
    if (name !== undefined) {
      return name;
    }
  }
  return MODULE_SCOPE;
}

const judgementKey = ({ file, scope, function: name }: { readonly file: string; readonly scope: string; readonly function: string }): string =>
  `${file}\n${scope}\n${name}`;

/** Each candidate with the reason recorded against it, and every judgement that matches no candidate, so a stale row is
 *  reported rather than kept. One judgement covers every call of its function in its case. */
export function judgeOracles(
  oracles: readonly OracleRow[],
  judgements: readonly OracleJudgement[],
): { readonly oracles: readonly OracleRow[]; readonly stale: readonly OracleJudgement[] } {
  const reasons = new Map(judgements.map((judgement) => [judgementKey(judgement), judgement.reason]));
  const matched = new Set(oracles.map(judgementKey));
  return {
    oracles: oracles.map((row) => {
      const reason = reasons.get(judgementKey(row));
      return reason === undefined ? row : { ...row, judged: reason };
    }),
    stale: judgements.filter((judgement) => !matched.has(judgementKey(judgement))),
  };
}

// A site's literal value: the name a selector or snapshot spells, else the literal itself. A home-class row always has
// one, because only a literal is classed against a production home.
const siteValue = (row: CensusRow): string => row.value ?? literalValue(row.text) ?? row.text;

const siteJudgementKey = ({ file, scope, value }: { readonly file: string; readonly scope: string; readonly value: string }): string =>
  `${file}\n${scope}\n${value}`;

/** Each home-class row a judgement covers, moved to `judged` with the class it held and the row's reason, and every
 *  judgement that covers no home-class row, so a stale row is reported rather than kept. One judgement covers every
 *  site of its value in its case. */
export function judgeSites(
  rows: readonly CensusRow[],
  judgements: readonly SiteJudgement[],
): { readonly rows: readonly CensusRow[]; readonly stale: readonly SiteJudgement[] } {
  const reasons = new Map(judgements.map((judgement) => [siteJudgementKey(judgement), judgement.reason]));
  const matched = new Set<string>();
  const judged = rows.map((row): CensusRow => {
    const key = siteJudgementKey({ file: row.file, scope: row.scope, value: siteValue(row) });
    const reason = reasons.get(key);
    if (reason === undefined || !isHomeClass(row.class)) {
      return row;
    }
    matched.add(key);
    return { ...row, class: "judged", judged: { from: row.class, reason } };
  });
  return { rows: judged, stale: judgements.filter((judgement) => !matched.has(siteJudgementKey(judgement))) };
}

// local name → the name a production module exports, for each named import; a namespace import maps to "*".
function productionImports(file: ts.SourceFile, path: string, aliases: TestAliases): Map<string, string> {
  const found = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause === undefined) {
      continue;
    }
    const clause = statement.importClause;
    // A relative path into `packages/` is a production module too.
    const testModule = testModuleOf(statement.moduleSpecifier, path, aliases);
    if (testModule !== undefined && !testModule.startsWith("packages/")) {
      continue;
    }
    const bindings = clause.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      found.set(bindings.name.text, "*");
    }
    for (const element of namedBindings(statement)) {
      found.set(element.name.text, (element.propertyName ?? element.name).text);
    }
  }
  return found;
}

// The production function a call names, through a named or a namespace import.
function importedCallee(call: ts.CallExpression, imports: ReadonlyMap<string, string>): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    const name = imports.get(callee.text);
    return name === "*" ? undefined : name;
  }
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && imports.get(callee.expression.text) === "*"
    ? callee.name.text
    : undefined;
}

// An identifier that names a value, not the member a property access reads.
const isValueName = (node: ts.Node): node is ts.Identifier =>
  ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node);

/**
 * Every call to a production label function whose name varies, written where an assertion reads a name: the text of
 * `toHaveText`, `toHaveAccessibleName` and their siblings, an asserted name attribute, the value a text read is compared
 * with, or a name or text filter of a locator inside the `expect` subject, directly or through a spec constant the
 * subject reads. A spec constant that holds such a call is followed to its declaration.
 */
export function oracleCalls(source: CensusSource, index: ProductionIndex, evidence: TestEvidence, aliases: TestAliases = new Map()): OracleRow[] {
  const at = parsedTest(source, aliases);
  const imports = productionImports(at.file, source.path, aliases);
  const found = new Map<ts.CallExpression, { readonly name: string; readonly kind: OracleKind; readonly homes: ReadonlySet<string> }>();
  const seen = new Set<ts.Node>();
  const declaredValue = (node: ts.Node): ts.Expression | undefined => (isValueName(node) ? at.declared.get(node.text)?.initializer : undefined);
  const collect = (node: ts.Node): void => {
    if (seen.has(node)) {
      return;
    }
    seen.add(node);
    const value = declaredValue(node);
    if (value !== undefined) {
      collect(value);
    }
    const name = ts.isCallExpression(node) ? importedCallee(node, imports) : undefined;
    const known = name === undefined ? undefined : index.labelFunctions.get(name);
    if (name !== undefined && known !== undefined && ts.isCallExpression(node)) {
      found.set(node, { name, ...known });
    }
    ts.forEachChild(node, collect);
  };
  const subjects = new Set<ts.Node>();
  // The locators an `expect` subject builds, through the spec constants it reads: each one's name positions.
  const collectSubject = (node: ts.Node): void => {
    if (subjects.has(node)) {
      return;
    }
    subjects.add(node);
    const value = declaredValue(node);
    if (value !== undefined) {
      collectSubject(value);
    }
    if (ts.isCallExpression(node)) {
      nameArguments(node).forEach(collect);
    }
    ts.forEachChild(node, collectSubject);
  };
  const visit = (node: ts.Node): void => {
    const subject = ts.isCallExpression(node) ? expectSubject(node) : undefined;
    if (subject !== undefined && ts.isCallExpression(node)) {
      nameArguments(node).forEach(collect);
      collectSubject(subject);
    }
    if (ts.isBinaryExpression(node)) {
      equatedValue(node).forEach(collect);
    }
    ts.forEachChild(node, visit);
  };
  visit(at.file);
  return byPosition(
    [...found].map(([call, { name, kind, homes: files }]) => {
      const homes = sorted(files);
      return {
        ...siteOf({ at, node: call }),
        function: name,
        kind,
        feature: preferredFeature(homes, source.path, evidence),
        homes,
        scope: enclosingScope(call, at.file),
      };
    }),
  );
}

function trackedFiles(repoRoot: string, globs: readonly string[]): CensusSource[] {
  return execNicedSync("git", ["ls-files", "--", ...globs], { cwd: repoRoot, maxBuffer: GIT_LIST_MAX_BUFFER })
    .split("\n")
    .filter((path) => path !== "")
    .map((path) => ({ path, text: readFileSync(join(repoRoot, path), "utf8") }));
}

// Each `@orb/testkit` entry and the test file its export map points at.
function testkitAliases(repoRoot: string): TestAliases {
  const manifest = z
    .object({ name: z.string(), exports: z.record(z.string(), z.string()) })
    .strip()
    .parse(JSON.parse(readFileSync(join(repoRoot, TESTKIT_ROOT, "package.json"), "utf8")));
  return new Map(Object.entries(manifest.exports).map(([entry, target]) => [join(manifest.name, entry), join(TESTKIT_ROOT, target)]));
}

// The module specifiers of a file's import and export-from declarations.
function moduleSpecifiers(file: ts.SourceFile): string[] {
  return file.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
}

// The client features a test file imports a module from, by any import spelling that names `features/<feature>/`.
function importedFeatures(source: CensusSource): string[] {
  if (!source.text.includes("features/")) {
    return [];
  }
  return [...new Set(moduleSpecifiers(parse(source)).flatMap((specifier) => IMPORTED_FEATURE.exec(specifier)?.[1] ?? []))];
}

// Every string a file writes as a literal, which is where a story is named by its mount path.
function stringLiterals(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

// The strings the stories a test file mounts author: a stories module it imports, or a story it names by path.
function mountedStrings(source: CensusSource, byPath: ReadonlyMap<string, CensusSource>): Set<string> {
  if (!source.text.includes("stories")) {
    return new Set();
  }
  const file = parse(source);
  const imported = moduleSpecifiers(file)
    .filter((specifier) => STORIES_IMPORT.test(specifier))
    .map((specifier) => join(dirname(source.path), specifier));
  const named = stringLiterals(file).flatMap((text) => {
    const module = STORY_PATH.exec(text)?.[1];
    return module === undefined ? [] : [`${module}.tsx`];
  });
  return new Set(
    [...imported, ...named].flatMap((path) => {
      const story = byPath.get(path);
      return story === undefined ? [] : [...fileStrings(story), ...templateFragments(parse(story))];
    }),
  );
}

/** The census of one checkout: the hand-written name sites, and the assertions that build their name with a label function. */
export interface Census {
  readonly rows: readonly CensusRow[];
  readonly oracles: readonly OracleRow[];
  /** The judgements in {@link JUDGED_ORACLES} that match no current candidate. */
  readonly staleJudgements: readonly OracleJudgement[];
  /** The judgements in {@link JUDGED_SITES} that cover no home-class site. */
  readonly staleSiteJudgements: readonly SiteJudgement[];
}

/** Run the census over the checkout's tracked files, each list sorted by file, line and column. */
export function runCensus(repoRoot: string): Census {
  const tests = trackedFiles(
    repoRoot,
    CENSUS_TEST_ROOTS.flatMap((root) => [`${root}/*.ts`, `${root}/*.tsx`]),
  );
  const index = productionIndex(trackedFiles(repoRoot, [...PRODUCTION_GLOBS, ...GUEST_GLOBS]));
  const testFiles = trackedFiles(repoRoot, ["tests/*.ts", "tests/*.tsx"]);
  const byPath = new Map(testFiles.map((source) => [source.path, source]));
  const evidence: TestEvidence = {
    authored: authoredStrings(testFiles),
    features: new Map(testFiles.map((source) => [source.path, importedFeatures(source)])),
    mounted: new Map(testFiles.map((source) => [source.path, mountedStrings(source, byPath)])),
  };
  const read: TestFileReader = (path) => byPath.get(path);
  const aliases = testkitAliases(repoRoot);
  const sites = new Map(
    tests
      .flatMap((source) => nameSites(source, read, aliases))
      .map((site) => [`${site.file}:${String(site.line)}:${String(site.column)}\n${site.value ?? ""}`, site]),
  );
  const judged = judgeOracles(byPosition(tests.flatMap((source) => oracleCalls(source, index, evidence, aliases))), JUDGED_ORACLES);
  const sitesJudged = judgeSites(
    [...sites.values()].map((site) => classifySite(site, index, evidence)),
    JUDGED_SITES,
  );
  return {
    rows: byPosition(sitesJudged.rows),
    oracles: judged.oracles,
    staleJudgements: judged.stale,
    staleSiteJudgements: sitesJudged.stale,
  };
}

/** The rows whose feature starts with `prefix`. */
export function inFeature<T extends { readonly feature: string }>(rows: readonly T[], prefix: string | undefined): T[] {
  return prefix === undefined ? [...rows] : rows.filter((row) => row.feature.startsWith(prefix));
}

/** A per-feature, per-class count table: features by site count, then by name; classes in {@link CENSUS_CLASSES} order. */
export function formatCensus(rows: readonly CensusRow[]): string {
  const present = CENSUS_CLASSES.filter((cls) => rows.some((row) => row.class === cls));
  const byFeature = Map.groupBy(rows, (row) => row.feature);
  const lines = [`feature | ${present.join(" | ")} | sites | files`];
  const ordered = [...byFeature].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
  for (const [feature, group] of ordered) {
    const counts = present.map((cls) => String(group.filter((row) => row.class === cls).length));
    lines.push(`${feature} | ${counts.join(" | ")} | ${String(group.length)} | ${String(new Set(group.map((row) => row.file)).size)}`);
  }
  const totals = present.map((cls) => String(rows.filter((row) => row.class === cls).length));
  lines.push(`total | ${totals.join(" | ")} | ${String(rows.length)} | ${String(new Set(rows.map((row) => row.file)).size)}`);
  return lines.join("\n");
}

const isUnjudgedBranching = (row: OracleRow): boolean => row.kind === "branching" && row.judged === undefined;

/** A per-feature count of {@link OracleRow} calls by kind, and of the branching ones no judgement covers: features by call
 *  count, then by name. */
export function formatOracles(oracles: readonly OracleRow[]): string {
  const counts = (group: readonly OracleRow[]): string =>
    [
      ...ORACLE_KINDS.map((kind) => group.filter((row) => row.kind === kind).length),
      group.filter(isUnjudgedBranching).length,
      group.length,
      new Set(group.map((row) => row.file)).size,
    ].join(" | ");
  const ordered = [...Map.groupBy(oracles, (row) => row.feature)].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
  return [
    `feature | ${ORACLE_KINDS.join(" | ")} | unjudged branching | oracle candidates | files`,
    ...ordered.map(([feature, group]) => `${feature} | ${counts(group)}`),
    `total | ${counts(oracles)}`,
  ].join("\n");
}

/** Every home-class site no judgement covers, the judged sites counted by reason, and every site judgement that covers
 *  no home-class site, one line each. */
export function formatSiteJudgements(rows: readonly CensusRow[], stale: readonly SiteJudgement[]): string {
  const homed = rows
    .filter((row) => isHomeClass(row.class))
    .map((row) => `${row.file}:${String(row.line)} ${JSON.stringify(siteValue(row))} ${row.class} in "${row.scope}"`);
  const judged = rows.filter((row) => row.judged !== undefined);
  const byReason = SITE_REASONS.map((reason) => `${reason} ${String(judged.filter((row) => row.judged?.reason === reason).length)}`).join(", ");
  const unmatched = stale.map((judgement) => `${judgement.file} ${JSON.stringify(judgement.value)} in "${judgement.scope}"`);
  return [
    `sites with a production home: ${String(homed.length)}`,
    ...homed,
    `judged sites: ${String(judged.length)} (${byReason})`,
    `site judgements matching no site: ${String(unmatched.length)}`,
    ...unmatched,
  ].join("\n");
}

/** Every branching candidate no judgement covers, and every judgement that matches no candidate, one line each. */
export function formatJudgements(oracles: readonly OracleRow[], stale: readonly OracleJudgement[]): string {
  const unjudged = oracles.filter(isUnjudgedBranching).map((row) => `${row.file}:${String(row.line)} ${row.function} in "${row.scope}"`);
  const unmatched = stale.map((judgement) => `${judgement.file} ${judgement.function} in "${judgement.scope}"`);
  return [
    `unjudged branching candidates: ${String(unjudged.length)}`,
    ...unjudged,
    `judgements matching no candidate: ${String(unmatched.length)}`,
    ...unmatched,
  ].join("\n");
}
