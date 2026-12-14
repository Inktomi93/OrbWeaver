// Literal hits of a name across the tracked tree: one `git grep` for as many names as a pattern holds, each hit
// classified by where it sits, and the `pnpm unwired hits` verb that prints them.
//
// The exported API ({@link HIT_KINDS}, {@link HIT_SCOPES}, {@link LiteralHit}, {@link searchLiterals},
// {@link literalStage}, {@link gitGrep}, {@link runHits}) is stable: the reference graph reuses this module, so a shape
// changed here changes the graph's literal evidence too.
//
// Rulings:
// - A searched name is any text on one line (isLiteralName): its pattern characters are escaped, so a quoted
//   `"content-type"` key is searched as its own text and never matched as something else, and only a name end that is a
//   word character takes a word boundary. A name that spans lines no grep line can hold and is refused. A caller
//   searches a member by the text it is read by, never by its bracket text.
// - TS and JS files are read on the graph program (D357): the caller hands in the NativeWorld it opened, the program's
//   own tree serves a file the program holds, and a file outside it is parsed alone through the same process. Every
//   other file is classified by its type. A literal search sees reads the compiler cannot: a JSON scenario, a
//   template, a plugin bundle, a script.
// - A code hit's read, write or call comes from occurrenceRoles in ./graph/roles.ts, so a hit and a graph site never
//   disagree on a role: an object literal key, a JSX attribute and a class member that supplies its value write, a
//   destructuring key reads, a type member's own name declares.
// - A generated file is the house markers' call alone (tooling/src/floor/paths/generated-file.ts).
// - A code hit (a read, write or call) in a file the program holds that the checker resolves to a declaration other
//   than the row's is another member of the same name, so it is no evidence for the row; an unresolved one stays. An
//   object literal key, a shorthand's included, also resolves to each member the key resolver (./graph/resolve.ts)
//   places it on, which it writes.
// - A hit holds a row only when it names the row's own declaration. A code hit names it when the checker resolves it
//   there (an object literal key its slot names). A read names it when the receiver, with casts, `satisfies`, `!` and
//   parentheses taken off, has a type with a property of that name that resolves to the declaration, a union's or
//   intersection's constituent included (ownedHits): an unresolved property read `(row as any).id`, a destructuring
//   element off its declaration's initializer `const { id } = row as any`, and a string whose whole text is the name,
//   parentheses taken off, as an element access's argument `(row as any)["id"]` or an `in` operand `"id" in (row as
//   object)`. A destructuring pattern with no initializer to read (a parameter, a nested or an assignment pattern, a
//   loop variable) only annotates.
// - A quoted property name in an object literal or a type holds only when the checker resolves it to the row's
//   declaration; a key of a `Record`-typed literal names the literal's own property and only annotates.
// - A receiver typed `any`, `unknown`, `object`, `Record<string, …>` or an index signature names no owner, so its reads
//   only annotate, quoted or not. A string in a value position (a returned value, a call argument, a JSX attribute
//   value, a `z.literal`) and a key that only contains the word annotate too.
// - The cost: a member read by name at runtime off data untyped from the start, never typed by its owner, can look
//   deletable.
// - A key in loaded data holds a row only when the type the product reads that data as carries the row's declaration
//   along the key's path. A bundle manifest is read as the host's manifest type (MANIFEST_TYPE), found through the
//   program by the contracts export the host imports it by; with no such export in the world its keys only annotate.
//   A JSON module a product file imports is typed by its own content, whose members its own keys declare, so its keys
//   never name another declaration and only annotate.
// - An import or export only annotates: one that binds the row's own declaration is always one of its own sites.
// - Only a saving hit in what the product runs or loads can stand for a product read (productRead): product source
//   the parser reads, the plugin bundles' included, never a migration, stylesheet or markup file beside it; a JSON
//   file a product module imports; each showcase bundle's manifest, which the release build packs into the shipped
//   zip; and source under snap, which drives the real app as its user does (D357, ./graph/state.ts productReader). A
//   hit in a test, the rest of the tooling or any other config is evidence to list, never to keep a row by.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import process from "node:process";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { SHOWCASE_PLUGIN_SLUGS } from "@orb/showcase-plugins";
import type {
  ClassDeclaration,
  ClassExpression,
  EnumDeclaration,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  InterfaceDeclaration,
  MethodDeclaration,
  MethodSignatureDeclaration,
  ModuleDeclaration,
  Node,
  ParameterDeclaration,
  PropertyAssignment,
  PropertyDeclaration,
  PropertySignatureDeclaration,
  SourceFile,
  TypeAliasDeclaration,
  TypeParameterDeclaration,
  VariableDeclaration,
} from "@typescript/native/ast";
import {
  getLeadingCommentRanges,
  getTokenAtPosition,
  getTrailingCommentRanges,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isEnumDeclaration,
  isExportDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isHeritageClause,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isJSDocNodeKind,
  isKeywordKind,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isModuleDeclaration,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeAssertion,
  isTypeNode,
  isTypeParameterDeclaration,
  isVariableDeclaration,
  SyntaxKind,
  skipTrivia,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Checker, Type } from "@typescript/native/sync";
import { isRemoteNode } from "@typescript/native/sync";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { UsageError } from "../floor/cli/run-tool.ts";
import { execGit, runGit } from "../floor/git/git.ts";
import { isGeneratedFile } from "../floor/paths/generated-file.ts";
import { looksLikeTestFilename } from "../floor/testing/test-kinds.ts";
import { editorLineOf, lineStartsOf } from "../floor/typescript/editor-lines.ts";
import { moduleSpecifiers } from "../floor/typescript/import-graph.ts";
import { showcaseSourceDirectory } from "../plugin-author-showcase/index.ts";
import { siteKey } from "./classify.ts";
import type { Verdict } from "./field-sort.ts";
import { openGraphWorld } from "./graph/build.ts";
import { allOf, Resolver, symbolsAtOf } from "./graph/resolve.ts";
import type { Role } from "./graph/roles.ts";
import { occurrenceRoles } from "./graph/roles.ts";
import { SNAP_SOURCE } from "./graph/state.ts";
import type { NativeWorld } from "./native.ts";
import { aliasTarget, childrenOf, constituents, declarationKeys, deepestAt, nameAt, nodePlace, sameNode, walkNodes } from "./native.ts";
import type { PluginSources } from "./plugin-surface.ts";
import { isPluginProduction as isProduction, readPluginSources } from "./plugin-surface.ts";

const DEAD: Verdict = "dead";
const ASK: Verdict = "ask";

// A short name's word match spans the whole tree.
const GREP_BUFFER = 268_435_456;
// `s`: the text runs to the end of the line, a CRLF file's trailing `\r` and a U+2028 inside it included.
const HIT_LINE = /^([^:]+):(\d+):(.*)$/su;

/** The flags every {@link gitGrep} passes. `-I`: a binary match prints `Binary file <path> matches`, which names no line
 *  and no text. */
export const GIT_GREP_FLAGS = ["-n", "-I"] as const;
/** The flags {@link searchLiterals} adds before each part's word pattern: a PCRE alternation, bounded where a name ends
 *  in a word character. */
export const WORD_GREP_FLAGS = ["-P", "-e"] as const;

/** One line `git grep -n` printed. */
export interface GrepLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/** `git grep -n` over the text files of `paths` at `rev`, or over the working tree's tracked files when `rev` is null.
 *  Exit 1 is no match, an answer; any other failure throws with its arguments and the child's error. */
export function gitGrep(root: string, rev: string | null, args: readonly string[], paths: readonly string[] = []): readonly GrepLine[] {
  const result = runGit(root, ["grep", ...GIT_GREP_FLAGS, ...args, ...(rev === null ? [] : [rev]), "--", ...paths], { maxBuffer: GREP_BUFFER });
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`git grep ${args.join(" ")} failed (${result.errorCode ?? `exit ${String(result.status)}`}): ${result.stderr.trim()}`);
  }
  const prefix = rev === null ? 0 : rev.length + 1;
  return result.stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const parsed = HIT_LINE.exec(line.slice(prefix));
      if (parsed === null) {
        throw new Error(`git grep printed a line that is not path:line:text: ${JSON.stringify(line)}`);
      }
      const [, file = "", number = "0", text = ""] = parsed;
      return { file, line: Number(number), text };
    });
}

/** Where a hit sits. `read`, `write`, `call`: a code occurrence by the graph's role rules. `type`: a type position.
 *  `declaration`: a declaration's own name. `keyword`: the word spelled as syntax (`get` in an accessor, `new`, `as`,
 *  `type` in `import type`), which names nothing. `import-export`: an import or export declaration, its specifier included.
 *  `string`: a string, regular expression or JSX text. `template`: a template literal's text. `jsdoc`, `comment`: a doc
 *  comment or any other comment. `doc`: Markdown, plain text or a file under docs/. `config-key`, `config-value`: a JSON
 *  or YAML key or value. `generated`: any hit in a generated file. `other`: a file of another type, such as a script or a
 *  stylesheet. */
export const HIT_KINDS = [
  "read",
  "write",
  "call",
  "type",
  "declaration",
  "keyword",
  "import-export",
  "string",
  "template",
  "jsdoc",
  "comment",
  "doc",
  "config-key",
  "config-value",
  "generated",
  "other",
] as const;
export type HitKind = (typeof HIT_KINDS)[number];

/** Which side of the tree holds a hit: package source, a test, the tooling and root configuration, or documentation. */
export const HIT_SCOPES = ["product", "test", "tooling", "docs"] as const;
export type HitScope = (typeof HIT_SCOPES)[number];

/** One occurrence of a name. */
export interface LiteralHit {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  /** `file:line`. */
  readonly at: string;
  /** The parsed file's UTF-16 offset of the hit, or null in a file the parser does not read. */
  readonly offset: number | null;
  /** Where the name holding the hit starts, the start a site key names: a private name's `#`, a quoted name's quote,
   *  else the hit's own offset; null where `offset` is. */
  readonly site: number | null;
  /** The graph program holds the file, so the graph sees this hit; false for a file outside every world. */
  readonly graph: boolean;
  readonly kind: HitKind;
  readonly scope: HitScope;
}

/** What one search over the tracked tree found. */
export interface LiteralSearch {
  /** Tracked files the search covered. */
  readonly files: number;
  /** Ignored paths `git ls-files` leaves out, directories counted once: node_modules, build output, reports. */
  readonly ignored: number;
  /** Each name's hits in `git grep` order, every occurrence on a line classified on its own. */
  readonly hits: ReadonlyMap<string, readonly LiteralHit[]>;
  /** The data files the product loads: each JSON file a product module imports and each showcase bundle's manifest. */
  readonly productData: ReadonlySet<string>;
  /** The declaration keys each resolved code hit in a held file goes to; a hit the checker resolves to nothing is absent. */
  readonly resolved: ReadonlyMap<LiteralHit, readonly string[]>;
  /** The hits in held product source whose whole quoted text is the name, as an `in` operand, an element access's
   *  argument or a property name: the key uses that hold a row the program holds no declaration for. */
  readonly keyed: ReadonlySet<LiteralHit>;
  /** For each read-shaped hit in a held file (an unresolved property or element read, a destructuring element, a
   *  whole-key `in` operand) and each bundle manifest key, the declaration keys of that name's members on the type the
   *  value is read as. */
  readonly owned: ReadonlyMap<LiteralHit, readonly string[]>;
  /** The plugin author and SDK sources, which count as product source beside the packages' own. */
  readonly plugins: PluginSources;
}

const PARSED = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const CONFIG_FILES = new Set([".json", ".jsonc", ".json5", ".yaml", ".yml"]);
const DOC_FILES = new Set([".md", ".mdx", ".txt", ".rst"]);
const DOCS_TREE = "docs/";
const PACKAGES_TREE = "packages/";
const TESTS_TREE = "tests/";
const NESTED_TESTS = "/__tests__/";

/** How a hit's file is read: parsed as TS or JS, a JSON or YAML config, documentation, or any other file. */
export const FILE_TYPES = ["parsed", "config", "doc", "other"] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** The {@link FILE_TYPES} member a tracked file is read as, by its extension and tree. */
export function fileType(file: string): FileType {
  const extension = extname(file);
  if (PARSED.has(extension)) {
    return "parsed";
  }
  if (CONFIG_FILES.has(extension)) {
    return "config";
  }
  return DOC_FILES.has(extension) || file.startsWith(DOCS_TREE) ? "doc" : "other";
}

function scopeOf(file: string, type: FileType): HitScope {
  if (type === "doc") {
    return "docs";
  }
  if (file.startsWith(TESTS_TREE) || file.includes(NESTED_TESTS) || looksLikeTestFilename(basename(file))) {
    return "test";
  }
  return file.startsWith(PACKAGES_TREE) ? "product" : "tooling";
}

const isGenerated = (root: string, file: string): boolean => isGeneratedFile(file, () => readFileSync(join(root, file), "utf8"));

// The characters both PCRE and a JavaScript `u` pattern read as syntax; each is escaped, and no other may be, since a
// `u` pattern refuses an escape of anything else.
const SYNTAX_CHARS = /[\\^$.|?*+()[\]{}]/gu;
const escaped = (name: string): string => name.replaceAll(SYNTAX_CHARS, (char) => `\\${char}`);
// ASCII, spelled out: git's PCRE reads a Greek or accented letter as a word character, JavaScript's `\w` does not.
const WORD_CHAR = "[A-Za-z0-9_$]";
const IS_WORD_CHAR = new RegExp(`^${WORD_CHAR}$`, "u");
// A grep line is one line of text, so a name that spans lines can never match one.
const LINE_BREAK = /[\r\n]/u;

/** Whether {@link searchLiterals} can search a name: any text on one line, its pattern characters escaped. */
export const isLiteralName = (name: string): boolean => name !== "" && !LINE_BREAK.test(name);

// A name end that is a word character takes a boundary there, so `id` never matches inside `idle`; an end that is not,
// the quote or dash of a `"content-type"` key, already stops the name. The names sharing both ends' boundaries share
// one group, so a part's pattern holds each boundary at most once per group.
const BOUNDARIES = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
] as const;

const endsInWord = (name: string): readonly [boolean, boolean] => [IS_WORD_CHAR.test(name.at(0) ?? ""), IS_WORD_CHAR.test(name.at(-1) ?? "")];

// One pattern for both passes: git grep finds the lines and the JavaScript pass finds each hit on them, so the two
// agree on every boundary. `git grep -w -F` with many names rescans each candidate and is far slower than one PCRE
// alternation on a large tree. Longer names come first, so one name that starts another never hides it.
function wordPattern(names: readonly string[]): string {
  return BOUNDARIES.flatMap(([before, after]) => {
    const group = names.filter((name) => {
      const [start, end] = endsInWord(name);
      return start === before && end === after;
    });
    if (group.length === 0) {
      return [];
    }
    const alternatives = group.toSorted((a, b) => b.length - a.length).map(escaped);
    return [`${before ? `(?<!${WORD_CHAR})` : ""}(?:${alternatives.join("|")})${after ? `(?!${WORD_CHAR})` : ""}`];
  }).join("|");
}
const wordsOf = (names: readonly string[]): RegExp => new RegExp(wordPattern(names), "gu");

// PCRE2 refuses a pattern whose compiled form passes 64 KiB, and git grep then exits with an error. A name compiles to
// two bytes for each byte of its text and three for its branch. The bound leaves half the limit spare.
const PATTERN_BUDGET = 32_768;
const BYTE_COST = 2;
const BRANCH_COST = 3;

// The names in runs that each fit one pattern, in their given order.
function patternParts(names: readonly string[]): readonly (readonly string[])[] {
  const parts: string[][] = [];
  let room = 0;
  for (const name of names) {
    const cost = BYTE_COST * Buffer.byteLength(name) + BRANCH_COST;
    const part = parts.at(-1);
    if (part === undefined || cost > room) {
      parts.push([name]);
      room = PATTERN_BUDGET - cost;
    } else {
      part.push(name);
      room -= cost;
    }
  }
  return parts;
}

// Files parsed per API batch: one round trip for the page, and the page's trees released before the next.
const PARSE_PAGE = 256;

const TEMPLATE_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail,
]);
const STRING_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.StringLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.JsxText,
  SyntaxKind.JsxTextAllWhiteSpaces,
]);
type PlainDeclaration =
  | VariableDeclaration
  | FunctionDeclaration
  | FunctionExpression
  | ClassDeclaration
  | ClassExpression
  | InterfaceDeclaration
  | TypeAliasDeclaration
  | EnumDeclaration
  | ModuleDeclaration
  | ParameterDeclaration
  | TypeParameterDeclaration;

// Declarations whose own name the graph's role rules judge: a key, a destructuring element, a member, a JSX attribute.
const ROLE_RULED: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.PropertyAssignment,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.BindingElement,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.PropertySignature,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
  SyntaxKind.GetAccessor,
  SyntaxKind.SetAccessor,
  SyntaxKind.EnumMember,
  SyntaxKind.JsxAttribute,
]);

function ancestors(node: Node): Node[] {
  const chain: Node[] = [];
  for (let up: Node = node; !isSourceFile(up); up = up.parent) {
    chain.push(up);
  }
  return chain;
}

// One kind for the roles of a code occurrence: a call outranks a store, a store outranks a read, and a key names a type's
// member. No role is a name the occurrence only declares.
function roleKind(roles: readonly Role[]): HitKind {
  if (roles.length === 0) {
    return "declaration";
  }
  if (roles.includes("call")) {
    return "call";
  }
  if (roles.includes("write")) {
    return "write";
  }
  return roles.includes("key") ? "type" : "read";
}

// A token naming a declaration, or the key of an element access: the role rules where they judge it, else a declaration.
function namedKind(token: Node): HitKind | null {
  const { parent } = token;
  if (isElementAccessExpression(parent) && sameNode(parent.argumentExpression, token)) {
    return roleKind(occurrenceRoles(token));
  }
  // `{ a: b } = o`: `b` names a new local; the role rules read `a`.
  if (isBindingElement(parent) && parent.propertyName !== undefined && sameNode(parent.name, token)) {
    return "declaration";
  }
  // The role rules judge any occurrence under these, their own name or not: `{ a: zq }` reads `zq`.
  if (ROLE_RULED.has(parent.kind)) {
    return roleKind(occurrenceRoles(token));
  }
  return isPlainDeclaration(parent) && sameNode(parent.name, token) ? "declaration" : null;
}

// A declaration of a local, a parameter or a named type, whose own name the role rules leave to the declaration.
const isPlainDeclaration = (node: Node): node is PlainDeclaration =>
  isVariableDeclaration(node) ||
  isFunctionDeclaration(node) ||
  isFunctionExpression(node) ||
  isClassDeclaration(node) ||
  isClassExpression(node) ||
  isInterfaceDeclaration(node) ||
  isTypeAliasDeclaration(node) ||
  isEnumDeclaration(node) ||
  isModuleDeclaration(node) ||
  isParameterDeclaration(node) ||
  isTypeParameterDeclaration(node);

// A class's `extends` names a value; every other heritage clause and type node is a type position.
const isClassExtends = (node: Node): boolean =>
  isExpressionWithTypeArguments(node) &&
  isHeritageClause(node.parent) &&
  node.parent.token === SyntaxKind.ExtendsKeyword &&
  (isClassDeclaration(node.parent.parent) || isClassExpression(node.parent.parent));

function inType(chain: readonly Node[]): boolean {
  for (const node of chain) {
    if (isClassExtends(node)) {
      return false;
    }
    if (isTypeNode(node) || isHeritageClause(node)) {
      return true;
    }
  }
  return false;
}

// The comment holding `position`, among the trivia before `token`: the previous token's trailing comments and the
// token's leading ones both start at its full start. Trivia that is no comment is a shebang.
function commentRange(text: string, token: Node, position: number): { readonly pos: number } | undefined {
  const ranges = [...(getTrailingCommentRanges(text, token.pos) ?? []), ...(getLeadingCommentRanges(text, token.pos) ?? [])];
  return ranges.find((candidate) => position >= candidate.pos && position < candidate.end);
}

function commentKind(text: string, token: Node, position: number): HitKind {
  const range = commentRange(text, token, position);
  return range !== undefined && text.startsWith("/**", range.pos) ? "jsdoc" : "comment";
}

// A doc node's span starts at its host's full start, so a plain comment in the same trivia, such as a `//` line above a
// doc block that ends the file, sits inside it too: only a position inside a doc comment's own range is `jsdoc`.
function docKind(text: string, chain: readonly Node[], position: number): HitKind {
  const host = chain.find((node) => !isJSDocNodeKind(node.kind));
  const range = host === undefined ? undefined : commentRange(text, host, position);
  return range === undefined || text.startsWith("/**", range.pos) ? "jsdoc" : "comment";
}

function parsedKind(source: SourceFile, position: number, token: Node): HitKind {
  const chain = ancestors(token);
  if (chain.some((node) => isJSDocNodeKind(node.kind))) {
    return docKind(source.text, chain, position);
  }
  if (position < skipTrivia(source.text, token.pos)) {
    return commentKind(source.text, token, position);
  }
  // The tree has no node for a keyword: the token is the navigator's own, with no symbol and nothing it reads.
  if (isKeywordKind(token.kind)) {
    return "keyword";
  }
  if (chain.some((node) => isImportDeclaration(node) || isImportEqualsDeclaration(node) || isExportDeclaration(node))) {
    return "import-export";
  }
  const named = namedKind(token);
  if (named !== null) {
    return named;
  }
  if (inType(chain)) {
    return "type";
  }
  if (TEMPLATE_KINDS.has(token.kind)) {
    return "template";
  }
  return STRING_KINDS.has(token.kind) ? "string" : roleKind(occurrenceRoles(token));
}

// A JSON or YAML key is the word followed by its colon, quoted or not.
const configKind = (text: string, index: number, name: string): HitKind =>
  /^["']?\s*:/u.test(text.slice(index + name.length)) ? "config-key" : "config-value";

// One name's occurrence on a grepped line, before its kind is known.
interface Found {
  readonly name: string;
  readonly line: GrepLine;
  readonly index: number;
}

/** Search the working tree's tracked files for each name as its own text, bounded where it ends in a word character,
 *  or null for a root with no git index. Parsed files are read on `world`, the graph program the caller owns. The search
 *  runs in the world's {@link literalSession}, so a name any earlier search of the world asked is answered from there.
 *  @throws Error when a name is not {@link isLiteralName} text on one line, before any search. */
export function searchLiterals(
  root: string,
  world: NativeWorld,
  names: readonly string[],
  readPlugins: () => PluginSources = () => readPluginSources(root),
): LiteralSearch | null {
  const session = literalSession(root, world, readPlugins);
  return world.batch([session.search(names, session.resolver())])[0] ?? null;
}

/** {@link searchLiterals} inside a request generator, resolving through `resolver`, which the caller builds before its
 *  batch. */
export function searchLiteralsOf(
  { root, world, readPlugins }: StageAt,
  names: readonly string[],
  resolver: Resolver,
): APIRequestGenerator<LiteralSearch | null> {
  return literalSession(root, world, readPlugins).search(names, resolver);
}

/** One name's search, kept by its session: the name's hits and what each held hit resolves to. */
interface NameSearch {
  readonly hits: readonly LiteralHit[];
  readonly resolved: ReadonlyMap<LiteralHit, readonly string[]>;
  readonly keyed: ReadonlySet<LiteralHit>;
  readonly owned: ReadonlyMap<LiteralHit, readonly string[]>;
  /** The data files among the name's hits that the program holds. */
  readonly heldData: ReadonlySet<string>;
}

/** The literal searches of one world, which share what does not change with the names asked: the plugin sources, the
 *  bundle manifests, the files the product imports, the manifest type, the resolver, which held files differ on disk,
 *  and each name's answer. The tracked-file counts are read on every search; a name is searched once per session. */
class LiteralSession {
  readonly #root: string;
  readonly #world: NativeWorld;
  readonly #readPlugins: () => PluginSources;
  readonly #names = new Map<string, NameSearch>();
  readonly #drift = new Map<string, { readonly stamp: string; readonly same: boolean }>();
  #plugins: PluginSources | undefined;
  #manifests: ReadonlySet<string> | undefined;
  #imported: ReadonlySet<string> | undefined;
  #manifestType: { readonly type: Type | undefined } | undefined;
  #resolver: Resolver | undefined;

  constructor(root: string, world: NativeWorld, readPlugins: () => PluginSources) {
    this.#root = root;
    this.#world = world;
    this.#readPlugins = readPlugins;
  }

  get #pluginSources(): PluginSources {
    this.#plugins ??= this.#readPlugins();
    return this.#plugins;
  }

  get #bundleManifests(): ReadonlySet<string> {
    this.#manifests ??= bundleManifests(this.#root);
    return this.#manifests;
  }

  /** The resolver the session's searches resolve through, made on first need before a batch. */
  resolver(): Resolver {
    this.#resolver ??= new Resolver(this.#world);
    return this.#resolver;
  }

  /** See {@link searchLiterals}; a search keeps the first resolver it is handed. */
  *search(names: readonly string[], resolver: Resolver): APIRequestGenerator<LiteralSearch | null> {
    const root = this.#root;
    const wanted = [...new Set(names)];
    const refused = wanted.filter((name) => !isLiteralName(name));
    if (refused.length > 0) {
      throw new Error(`literal hits: ${refused.map((name) => JSON.stringify(name)).join(", ")} not text on one line`);
    }
    if (!existsSync(join(root, ".git"))) {
      return null;
    }
    const tracked = execGit(root, ["ls-files", "-z"]).split("\0").filter(Boolean);
    const ignored = execGit(root, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]).split("\0").filter(Boolean).length;
    const fresh = wanted.filter((name) => !this.#names.has(name));
    if (fresh.length > 0) {
      yield* this.#searchFresh(fresh, new Set(tracked), resolver);
    }
    const found = wanted.map((name) => this.#names.get(name) as NameSearch);
    const heldData = new Set(found.flatMap((each) => [...each.heldData]));
    return {
      files: tracked.length,
      ignored,
      hits: new Map(wanted.map((name, at) => [name, found[at]?.hits ?? []])),
      productData: heldData.size === 0 ? this.#bundleManifests : yield* this.#productData(heldData),
      resolved: new Map(found.flatMap((each) => [...each.resolved])),
      keyed: new Set(found.flatMap((each) => [...each.keyed])),
      owned: new Map(found.flatMap((each) => [...each.owned])),
      plugins: this.#pluginSources,
    };
  }

  *#searchFresh(names: readonly string[], tracked: ReadonlySet<string>, asking: Resolver): APIRequestGenerator<void> {
    const root = this.#root;
    const world = this.#world;
    const scanner = nameScanner(names);
    const byFile = this.#heldTextHits(scanner, { tracked, grepped: grepNames(root, names, scanner) });
    const { classified, alone } = classifyHeld(root, world, byFile);
    for (let at = 0; at < alone.length; at += PARSE_PAGE) {
      // git grep read the disk earlier, so the parse is searched in its own text: an edit between the two moves no hit
      parsePage(world, alone.slice(at, at + PARSE_PAGE), (file, source) => {
        classified.set(file, parsedHits(source, file, textHits(source.text, file, scanner), false));
      });
    }
    const hits = new Map<string, LiteralHit[]>(names.map((name) => [name, []]));
    for (const file of byFile.keys()) {
      for (const hit of classified.get(file) ?? []) {
        hits.get(hit.name)?.push(hit);
      }
    }
    const all = [...hits.values()].flat();
    const plugins = this.#pluginSources;
    this.#resolver ??= asking;
    const resolver = this.#resolver;
    const resolved = yield* resolvedHits(world, resolver, all);
    const keyed = keyedHits(world, all, plugins);
    const owned = new Map([...(yield* ownedHits(world, resolver, all, resolved)), ...(yield* this.#manifestOwned(resolver, all))]);
    for (const [name, list] of hits) {
      this.#names.set(name, {
        hits: list,
        resolved: new Map(list.flatMap((hit) => (resolved.has(hit) ? [[hit, resolved.get(hit) ?? []] as const] : []))),
        keyed: new Set(list.filter((hit) => keyed.has(hit))),
        owned: new Map(list.flatMap((hit) => (owned.has(hit) ? [[hit, owned.get(hit) ?? []] as const] : []))),
        heldData: new Set(list.flatMap(({ file }) => (fileType(file) === "config" && world.has(file) ? [file] : []))),
      });
    }
  }

  // The data files among `held` that the product loads: a JSON file the program holds that a product module imports
  // (its import resolved by the program, so a JSON a test or a script imports stays out), and every manifest.
  *#productData(held: ReadonlySet<string>): APIRequestGenerator<ReadonlySet<string>> {
    if (this.#imported === undefined) {
      const world = this.#world;
      const plugins = this.#pluginSources;
      const table = yield* world.resolvedImportsOf();
      this.#imported = new Set(
        world.files
          .filter((source) => isProduction(world.fileOfSource(source), plugins))
          .flatMap((source) => (table.get(source.fileName) ?? []).flatMap((file) => (file === undefined ? [] : [relative(this.#root, file)]))),
      );
    }
    const imported = this.#imported;
    return new Set([...this.#bundleManifests, ...[...held].filter((file) => imported.has(file))]);
  }

  // What each bundle manifest key names on the host's manifest type, along its path.
  *#manifestOwned(resolver: Resolver, hits: readonly LiteralHit[]): APIRequestGenerator<ReadonlyMap<LiteralHit, readonly string[]>> {
    const manifests = this.#bundleManifests;
    const keys = hits.filter((hit) => hit.kind === "config-key" && manifests.has(hit.file));
    if (keys.length === 0) {
      return new Map();
    }
    this.#manifestType ??= { type: yield* manifestType(this.#root, this.#world) };
    return yield* manifestOwned({ world: this.#world, resolver, type: this.#manifestType.type }, keys);
  }

  // git grep reads the disk, but a held file's hits are placed on the program's text. A whole-tree run lasts hours while
  // the worktree changes under it, so each tracked file the program holds whose disk text differs is searched in the
  // program's text instead, by LF lines as git counts them. A file is read again only when its stat moved since the
  // session last compared it.
  #heldTextHits(
    scanner: NameScanner,
    { tracked, grepped }: { readonly tracked: ReadonlySet<string>; readonly grepped: ReadonlyMap<string, readonly Found[]> },
  ): ReadonlyMap<string, readonly Found[]> {
    const byFile = new Map(grepped);
    const world = this.#world;
    for (const source of world.files) {
      const file = world.fileOfSource(source);
      if (!tracked.has(file) || this.#sameOnDisk(file, source.text)) {
        continue;
      }
      const found = textHits(source.text, file, scanner);
      if (found.length === 0) {
        byFile.delete(file);
      } else {
        byFile.set(file, found);
      }
    }
    return byFile;
  }

  #sameOnDisk(file: string, text: string): boolean {
    const stats = statSync(join(this.#root, file), { bigint: true, throwIfNoEntry: false });
    const stamp = stats === undefined ? "" : `${String(stats.ino)}:${String(stats.size)}:${String(stats.mtimeNs)}:${String(stats.ctimeNs)}`;
    const known = this.#drift.get(file);
    if (known?.stamp === stamp) {
      return known.same;
    }
    const same = diskText(this.#root, file) === text;
    this.#drift.set(file, { stamp, same });
    return same;
  }
}

// One session per world and root: a world's program never changes, so what a search learned of it holds for the world's
// life.
const SESSIONS = new WeakMap<NativeWorld, Map<string, LiteralSession>>();

/** The literal session of `world` over `root`'s tracked tree, made on first use. `readPlugins` is read once, when a
 *  search first needs the plugin sources; a later caller's reader is not asked. */
function literalSession(root: string, world: NativeWorld, readPlugins: () => PluginSources = () => readPluginSources(root)): LiteralSession {
  return SESSIONS.getOrInsertComputed(world, () => new Map()).getOrInsertComputed(root, () => new LiteralSession(root, world, readPlugins));
}

// Every showcase bundle's manifest under the source directory the release build packs from.
const bundleManifests = (root: string): ReadonlySet<string> =>
  new Set(SHOWCASE_PLUGIN_SLUGS.map((slug) => relative(root, join(showcaseSourceDirectory(root), slug, PLUGIN_MANIFEST_ENTRY))));

// The type the host parses a bundle manifest into (pluginManifestSchema's output): the contracts export specifier the
// host imports it by, and the alias's name there.
const MANIFEST_TYPE = { specifier: "@orb/contracts/plugin", alias: "PluginManifest" } as const;

// The manifest type through the program: the specifier resolved from a held file that imports it, and the alias among
// that module's exports. Undefined when no held file imports it or it resolves outside the world.
function* manifestType(root: string, world: NativeWorld): APIRequestGenerator<Type | undefined> {
  const importer = world.files
    .flatMap((source) => moduleSpecifiers(source).flatMap((specifier) => (specifier.text === MANIFEST_TYPE.specifier ? [{ source, specifier }] : [])))
    .at(0);
  if (importer === undefined) {
    return undefined;
  }
  const { checker } = world;
  const [found] = yield* allOf([
    (function* (): APIRequestGenerator<{ readonly held: boolean; readonly type: Type | undefined }> {
      const module = yield* world.program.getResolvedModuleFromModuleSpecifier.gen(importer.specifier, importer.source.fileName);
      const file = module?.resolvedFileName === undefined ? undefined : world.source(relative(root, module.resolvedFileName));
      const symbol = file === undefined ? undefined : yield* checker.getSymbolAtLocation.gen(file);
      if (symbol === undefined) {
        return { held: false, type: undefined };
      }
      const exported = (yield* checker.getExportsOfModule.gen(symbol)).find(({ name }) => name === MANIFEST_TYPE.alias);
      const alias = yield* aliasTarget(checker, exported);
      return { held: true, type: alias === undefined ? undefined : yield* checker.getDeclaredTypeOfSymbol.gen(alias) };
    })(),
  ]);
  if (found?.held === true && found.type === undefined) {
    throw new Error(
      `literal hits: ${MANIFEST_TYPE.specifier} resolves in the program but exports no ${MANIFEST_TYPE.alias}, the type a manifest is parsed into`,
    );
  }
  return found?.type;
}

// An array element's step on a data key's path from the document's root; every other step is the enclosing key's name.
const ITEM: null = null;
type DataStep = string | typeof ITEM;

// The path of each key of a parsed data file, by the key's git line and name.
function dataPaths(source: SourceFile): ReadonlyMap<string, readonly (readonly DataStep[])[]> {
  const paths = new Map<string, DataStep[][]>();
  const visit = (node: Node): boolean => {
    if (isPropertyAssignment(node) && isStringLiteral(node.name)) {
      const line = editorLineOf(source, node.name.getStart(source));
      const key = `${String(line)}:${node.name.text}`;
      paths.getOrInsert(key, []).push(pathOf(node));
    }
    return true;
  };
  walkNodes(childrenOf(source), visit);
  return paths;
}

// The steps from the document's root down to the object that holds `key`.
function pathOf(key: PropertyAssignment): DataStep[] {
  const steps: DataStep[] = [];
  let node: Node = key.parent;
  while (true) {
    const { parent } = node;
    if (isArrayLiteralExpression(parent)) {
      steps.unshift(ITEM);
      node = parent;
    } else if (isPropertyAssignment(parent) && isStringLiteral(parent.name)) {
      steps.unshift(parent.name.text);
      node = parent.parent;
    } else {
      return steps;
    }
  }
}

// The types one step below `types`: an array's element type, or the type of each member the resolver names by the
// step on each type.
function* stepTypes(resolver: Resolver, checker: Checker, types: readonly Type[], step: DataStep): APIRequestGenerator<readonly Type[]> {
  const next: Type[] = [];
  for (const type of types) {
    next.push(...(step === ITEM ? yield* elementTypes(checker, type) : yield* memberTypes(resolver, checker, type, step)));
  }
  return next;
}

function* elementTypes(checker: Checker, type: Type): APIRequestGenerator<readonly Type[]> {
  const elements: Type[] = [];
  for (const arm of yield* constituents(type)) {
    if ((yield* checker.isArrayType.gen(arm)) && arm.isTypeReference()) {
      elements.push(...(yield* checker.getTypeArguments.gen(arm)).slice(0, 1));
    }
  }
  return elements;
}

function* memberTypes(resolver: Resolver, checker: Checker, type: Type, name: string): APIRequestGenerator<readonly Type[]> {
  const types: Type[] = [];
  for (const member of yield* resolver.named(type, name)) {
    types.push(yield* checker.getTypeOfSymbol.gen(member));
  }
  return types;
}

// The declaration keys of the members a data key names on `type`, along its path.
function* dataMembers(
  resolver: Resolver,
  checker: Checker,
  type: Type,
  { paths, name }: { readonly paths: readonly (readonly DataStep[])[]; readonly name: string },
): APIRequestGenerator<readonly string[]> {
  const keys: string[] = [];
  for (const path of paths) {
    let types: readonly Type[] = [type];
    for (const step of path) {
      types = yield* stepTypes(resolver, checker, types, step);
    }
    for (const owner of types) {
      keys.push(...(yield* resolver.named(owner, name)).flatMap((member) => declarationKeys(member)));
    }
  }
  return keys;
}

// What each bundle manifest key names on the host's manifest type `type`, along its path.
function* manifestOwned(
  { world, resolver, type }: { readonly world: NativeWorld; readonly resolver: Resolver; readonly type: Type | undefined },
  keys: readonly LiteralHit[],
): APIRequestGenerator<ReadonlyMap<LiteralHit, readonly string[]>> {
  if (type === undefined) {
    return new Map();
  }
  const paths = new Map<string, ReadonlyMap<string, readonly (readonly DataStep[])[]>>();
  parsePage(world, [...new Set(keys.map(({ file }) => file))], (file, source) => {
    paths.set(file, dataPaths(source));
  });
  const { checker } = world;
  const members = yield* allOf(
    keys.map((hit) => dataMembers(resolver, checker, type, { paths: paths.get(hit.file)?.get(`${String(hit.line)}:${hit.name}`) ?? [], name: hit.name })),
  );
  return new Map(keys.map((hit, at) => [hit, members[at] ?? []] as const));
}

const CODE_KINDS: ReadonlySet<HitKind> = new Set<HitKind>(["read", "write", "call"]);
const TEXT_KINDS: ReadonlySet<HitKind> = new Set<HitKind>(["string", "template"]);
// A quoted key is a string hit, or a code hit where the role rules judge it: an element access, an object literal key.
const KEY_KINDS: ReadonlySet<HitKind> = new Set<HitKind>([...TEXT_KINDS, ...CODE_KINDS]);

// The hits in held product source that are a key use: a string whose whole text is the name, as an `in` operand, an
// element access's argument or a property name (quoted, or a computed name from a literal). A string in a value
// position, such as a returned value, a call argument or a JSX attribute value, is copy or data, never a key use, even
// where the checker types its slot as a literal union that holds the name; so is a key that only contains the word. A
// row with a declaration needs more: the receiver test in ownedHits.
function keyedHits(world: NativeWorld, hits: readonly LiteralHit[], plugins: PluginSources): ReadonlySet<LiteralHit> {
  return new Set(
    hits.filter((hit) => {
      const token =
        hit.graph && hit.offset !== null && KEY_KINDS.has(hit.kind) && isProduction(hit.file, plugins) ? heldNodeAt(world, hit, hit.offset) : undefined;
      return token !== undefined && isWholeKey(token, hit.name);
    }),
  );
}

// A string or no-substitution template whose text is `name`, sitting where a key goes.
function isWholeKey(token: Node, name: string): boolean {
  if (!isWholeText(token, name)) {
    return false;
  }
  const key = keyNode(token);
  const { parent } = key;
  return (isElementAccessExpression(parent) && sameNode(parent.argumentExpression, key)) || inKeySyntax(key);
}

const isWholeText = (token: Node, name: string): boolean => (isStringLiteral(token) || isNoSubstitutionTemplateLiteral(token)) && token.text === name;

// A key with its parentheses: `x[("k")]` and `("k") in x` key by the parenthesized string.
function keyNode(token: Node): Node {
  let key = token;
  while (isParenthesizedExpression(key.parent)) {
    key = key.parent;
  }
  return key;
}

// Key syntax: an `in` operand, a computed name, or a quoted member or property name.
function inKeySyntax(key: Node): boolean {
  const { parent } = key;
  if (isBinaryExpression(parent)) {
    return parent.operatorToken.kind === SyntaxKind.InKeyword && sameNode(parent.left, key);
  }
  return isComputedPropertyName(parent) || (isNamedMember(parent) && sameNode(parent.name, key));
}

const isNamedMember = (
  node: Node,
): node is PropertyAssignment | PropertySignatureDeclaration | PropertyDeclaration | MethodDeclaration | MethodSignatureDeclaration =>
  isPropertyAssignment(node) ||
  isPropertySignatureDeclaration(node) ||
  isPropertyDeclaration(node) ||
  isMethodDeclaration(node) ||
  isMethodSignatureDeclaration(node);

// The token each hit in a held file starts at, found once when the hit is classified.
const HELD_TOKENS = new WeakMap<LiteralHit, Node>();

// The token a held file's hit starts at.
function heldNodeAt(world: NativeWorld, hit: LiteralHit, offset: number): Node | undefined {
  const kept = HELD_TOKENS.get(hit);
  if (kept !== undefined) {
    return kept;
  }
  const source = world.source(hit.file);
  return source === undefined ? undefined : getTokenAtPosition(source, offset);
}

// Every node bound for the checker that did not come from the program's own tree, named with where it came from, so a
// failing batch lists all its offenders rather than the API's first refusal.
function sendable(query: string, asked: readonly { readonly node: Node; readonly what: string }[]): void {
  const foreign = asked.filter(({ node }) => !isRemoteNode(node));
  if (foreign.length > 0) {
    throw new Error(
      `literal hits: ${String(foreign.length)} of ${String(asked.length)} nodes for ${query} are not from the program's tree:\n${foreign.map(({ node, what }) => `  ${what}: ${nodePlace(node)}`).join("\n")}`,
    );
  }
}

// What each code hit in a held file resolves to, in one batched lookup. A shorthand destructuring element resolves to
// the local it declares, never the member it reads, so it stays unresolved for the receiver test.
function* resolvedHits(world: NativeWorld, resolver: Resolver, hits: readonly LiteralHit[]): APIRequestGenerator<ReadonlyMap<LiteralHit, readonly string[]>> {
  const asked = hits.flatMap((hit) => {
    const node = hit.graph && hit.offset !== null && CODE_KINDS.has(hit.kind) ? heldNodeAt(world, hit, hit.offset) : undefined;
    return node === undefined || isShorthandBinding(node) ? [] : [{ hit, node }];
  });
  sendable(
    "the literal hits' code reads",
    asked.map(({ hit, node }) => ({ node, what: `hit ${hit.at} ${hit.kind} of ${hit.name}, node from getTokenAtPosition at ${String(hit.offset)}` })),
  );
  const symbols = yield* symbolsAtOf(
    world,
    asked.map(({ node }) => node),
  );
  const keyed = asked.map(({ node }) => isLiteralKeyName(node));
  // A hit keys rows by its members' own declarations, so it asks for the members and no home.
  const placed = yield* resolver.keyMembersOf(asked.flatMap(({ node }, at) => (keyed[at] === true ? [{ node }] : [])));
  let next = 0;
  return new Map(
    asked.flatMap(({ hit }, at) => {
      const resolution = keyed[at] === true ? placed[next++] : null;
      const slots = resolution?.outcome === "members" ? resolution.members : [];
      const keys = [...new Set([symbols[at], ...slots].flatMap((symbol) => (symbol === undefined ? [] : declarationKeys(symbol))))];
      return keys.length === 0 ? [] : [[hit, keys] as const];
    }),
  );
}

const isShorthandBinding = (token: Node): boolean =>
  isBindingElement(token.parent) &&
  token.parent.propertyName === undefined &&
  sameNode(token.parent.name, token) &&
  isObjectBindingPattern(token.parent.parent);

// What each read-shaped hit in a held file names through the value it is read off, in one batched lookup: an
// unresolved property or element read, a destructuring element, and a whole-key string as an `in` operand.
function* ownedHits(
  world: NativeWorld,
  resolver: Resolver,
  hits: readonly LiteralHit[],
  resolved: ReadonlyMap<LiteralHit, readonly string[]>,
): APIRequestGenerator<ReadonlyMap<LiteralHit, readonly string[]>> {
  const reads = hits.flatMap((hit) => {
    const asked = (CODE_KINDS.has(hit.kind) && !resolved.has(hit)) || TEXT_KINDS.has(hit.kind);
    const token = asked && hit.graph && hit.offset !== null ? heldNodeAt(world, hit, hit.offset) : undefined;
    const receiver = token === undefined ? undefined : receiverOf(token, hit.name);
    return receiver === undefined ? [] : [{ hit, receiver }];
  });
  sendable(
    "the literal hits' owners",
    reads.map(({ hit, receiver }) => ({ node: receiver, what: `hit ${hit.at} ${hit.kind} of ${hit.name}, the value it is read off` })),
  );
  const { checker } = world;
  const members = yield* allOf(
    reads.map(function* ({ hit, receiver }) {
      return yield* resolver.named(yield* checker.getTypeAtLocation.gen(receiver), hit.name);
    }),
  );
  return new Map(reads.map(({ hit }, at) => [hit, (members[at] ?? []).flatMap((symbol) => declarationKeys(symbol))] as const));
}

// The value a read names a member off, with parentheses, casts, `satisfies` and non-null assertions taken off: a
// property access's object, a destructuring element's declaration initializer, and for a string whose whole text is
// the name, an element access's object or an `in` operand's right side. `(row as any).id`, `const { id } = row as
// any`, `(row as any)["id"]` and `"id" in (row as object)` all read `row`.
function receiverOf(token: Node, name: string): Expression | undefined {
  const whole = isWholeText(token, name);
  const key = keyNode(token);
  const { parent } = key;
  let value: Expression | undefined;
  if (isPropertyAccessExpression(token.parent) && sameNode(token.parent.name, token)) {
    value = token.parent.expression;
  } else if (isBindingElement(token.parent)) {
    value = boundFrom(token, whole);
  } else if (whole && isElementAccessExpression(parent) && sameNode(parent.argumentExpression, key)) {
    value = parent.expression;
  } else if (whole && isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.InKeyword && sameNode(parent.left, key)) {
    value = parent.right;
  }
  while (
    value !== undefined &&
    (isParenthesizedExpression(value) || isAsExpression(value) || isSatisfiesExpression(value) || isNonNullExpression(value) || isTypeAssertion(value))
  ) {
    value = value.expression;
  }
  return value;
}

// The initializer a destructuring element reads its key off: `{ id }` and `{ id: local }` and `{ "id": local }` of a
// variable declaration's object pattern. A pattern with no initializer of its own reads no receiver here.
function boundFrom(token: Node, whole: boolean): Expression | undefined {
  const element = token.parent;
  if (!(isBindingElement(element) && isObjectBindingPattern(element.parent) && sameNode(element.propertyName ?? element.name, token))) {
    return undefined;
  }
  const declaration = element.parent.parent;
  return (whole || isIdentifier(token)) && isVariableDeclaration(declaration) ? declaration.initializer : undefined;
}

// An object literal key, a shorthand's included, writes the member its slot names, while the checker's symbol for the
// key is the literal's own property (and a shorthand's value the local it reads): the key also goes to each member the
// resolver places it on.
function isLiteralKeyName(node: Node): boolean {
  const key = node.parent;
  return (
    (isPropertyAssignment(key) || isShorthandPropertyAssignment(key) || isMethodDeclaration(key)) &&
    sameNode(key.name, node) &&
    isObjectLiteralExpression(key.parent)
  );
}

// The declaration keys each row's known sites resolve to in the held files: the row's own member, however many
// declarations it merges. An empty set (no known site the program holds resolves) drops no hit.
function* rowDeclarations(
  world: NativeWorld,
  rows: readonly { readonly member: string; readonly known: readonly string[] }[],
): APIRequestGenerator<readonly ReadonlySet<string>[]> {
  const asked = rows.flatMap((row, at) =>
    row.known.flatMap((key) => {
      const split = key.lastIndexOf(":");
      const source = world.source(key.slice(0, split));
      const node = source === undefined ? undefined : nameAt(source, Number(key.slice(split + 1)));
      return node === undefined ? [] : [{ at, node, what: `known site ${key} of ${row.member}, node from the tree walk` }];
    }),
  );
  sendable("the rows' known sites", asked);
  const symbols = yield* symbolsAtOf(
    world,
    asked.map(({ node }) => node),
  );
  const keys = rows.map(() => new Set<string>());
  for (const [index, { at }] of asked.entries()) {
    const symbol = symbols[index];
    for (const key of symbol === undefined ? [] : declarationKeys(symbol)) {
      keys[at]?.add(key);
    }
  }
  return keys;
}

// Every file's hits but those of the parsed files the program does not hold, which come back to be parsed alone.
function classifyHeld(
  root: string,
  world: NativeWorld,
  byFile: ReadonlyMap<string, readonly Found[]>,
): { readonly classified: Map<string, readonly LiteralHit[]>; readonly alone: readonly string[] } {
  const classified = new Map<string, readonly LiteralHit[]>();
  const alone: string[] = [];
  for (const [file, found] of byFile) {
    const type = fileType(file);
    const generated = isGenerated(root, file);
    const held = type === "parsed" && !generated ? world.source(file) : undefined;
    if (held !== undefined) {
      classified.set(file, parsedHits(held, file, found, true));
    } else if (type === "parsed" && !generated) {
      alone.push(file);
    } else {
      classified.set(file, unparsedHits(file, type, generated, found));
    }
  }
  return { classified, alone };
}

/** Finds each name on a line as a search of that name alone would: one alternation finds every place some name
 *  starts, and each name is tried there with its own boundaries, so `type` inside `content-type` is found beside
 *  `content-type` and a name's own matches never overlap. */
interface NameScanner {
  readonly parts: readonly {
    readonly words: RegExp;
    /** The part's names by their first UTF-16 unit, with whether each takes a word boundary before and after. */
    readonly byFirst: ReadonlyMap<string, readonly { readonly name: string; readonly before: boolean; readonly after: boolean }[]>;
  }[];
}

function nameScanner(names: readonly string[]): NameScanner {
  return {
    parts: patternParts(names).map((part) => {
      const byFirst = new Map<string, { readonly name: string; readonly before: boolean; readonly after: boolean }[]>();
      for (const name of part) {
        const [before, after] = endsInWord(name);
        byFirst.getOrInsert(name.charAt(0), []).push({ name, before, after });
      }
      return { words: wordsOf(part), byFirst };
    }),
  };
}

// Each name's matches on one line, as `matchAll` of that name's pattern alone finds them, in the order of position.
function scanLine(scanner: NameScanner, text: string): readonly { readonly name: string; readonly index: number }[] {
  const found: { readonly name: string; readonly index: number }[] = [];
  const next = new Map<string, number>();
  for (const { words, byFirst } of scanner.parts) {
    words.lastIndex = 0;
    for (let match = words.exec(text); match !== null; match = words.exec(text)) {
      const at = match.index;
      for (const { name, before, after } of byFirst.get(text.charAt(at)) ?? []) {
        const end = at + name.length;
        if (
          at >= (next.get(name) ?? 0) &&
          text.startsWith(name, at) &&
          !(before && IS_WORD_CHAR.test(text.charAt(at - 1))) &&
          !(after && IS_WORD_CHAR.test(text.charAt(end)))
        ) {
          found.push({ name, index: at });
          next.set(name, end);
        }
      }
      words.lastIndex = at + 1;
    }
  }
  return found.toSorted((a, b) => a.index - b.index);
}

// Each part's lines are read for the names alone, so a line two parts find gives each name's hit once. Files come in
// path order whatever parts the names fell into, so a name's hits never depend on the names searched beside it.
function grepNames(root: string, names: readonly string[], scanner: NameScanner): ReadonlyMap<string, readonly Found[]> {
  const byFile = new Map<string, Found[]>();
  const lines = new Map<string, Set<number>>();
  for (const part of patternParts(names)) {
    for (const line of gitGrep(root, null, [...WORD_GREP_FLAGS, wordPattern(part)])) {
      // a line another part found already holds every name's hit on it
      const read = lines.getOrInsertComputed(line.file, () => new Set());
      if (read.has(line.line)) {
        continue;
      }
      read.add(line.line);
      byFile.getOrInsert(line.file, []).push(...scanLine(scanner, line.text).map(({ name, index }) => ({ name, line, index })));
    }
  }
  return new Map(
    [...byFile]
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([file, found]) => [file, found.toSorted((a, b) => a.line.line - b.line.line)] as const)
      .filter(([, found]) => found.length > 0),
  );
}

// The text a tracked file holds on disk, without the byte-order mark the program's text drops; null when it is gone.
function diskText(root: string, file: string): string | null {
  const path = join(root, file);
  if (!existsSync(path)) {
    return null;
  }
  const text = readFileSync(path, "utf8");
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
}

// The hits of the scanner's names in a file's text, by LF lines as git counts them.
function textHits(text: string, file: string, scanner: NameScanner): readonly Found[] {
  return text.split("\n").flatMap((lineText, at) => {
    const line = { file, line: at + 1, text: lineText };
    return scanLine(scanner, lineText).map(({ name, index }) => ({ name, line, index }));
  });
}

// One batch of files the program does not hold, each parsed alone and released once `read` has classified it.
function parsePage(world: NativeWorld, page: readonly string[], read: (file: string, source: SourceFile) => void): void {
  const retained = world.parseAlone(page);
  try {
    page.forEach((file, index) => {
      const source = retained[index]?.sourceFile;
      if (source === undefined) {
        throw new Error(`literal hits: the API returned no tree for ${file}`);
      }
      read(file, source);
    });
  } finally {
    for (const lease of retained) {
      lease.dispose();
    }
  }
}

function unparsedKind(type: FileType, generated: boolean, { name, line, index }: Found): HitKind {
  if (generated) {
    return "generated";
  }
  if (type === "config") {
    return configKind(line.text, index, name);
  }
  return type === "doc" ? "doc" : "other";
}

function unparsedHits(file: string, type: FileType, generated: boolean, found: readonly Found[]): readonly LiteralHit[] {
  const scope = scopeOf(file, type);
  return found.map((hit) => ({
    name: hit.name,
    file,
    line: hit.line.line,
    at: `${file}:${String(hit.line.line)}`,
    offset: null,
    site: null,
    graph: false,
    scope,
    kind: unparsedKind(type, generated, hit),
  }));
}

// git counts lines by LF alone; TypeScript's line table also breaks at CR, U+2028 and U+2029, so a git line number read
// through getPositionOfLineAndCharacter lands short after any of those. Each hit is placed by LF line starts over the
// text its line came from, both in UTF-16 units.
// The program's text drops a leading byte-order mark that git's first line still carries.
const BYTE_ORDER_MARK = "\u{feff}";

// Every line a hit comes from is the text the hit is placed on, line for line: a held file whose disk text matches the
// program's, a held file searched in the program's text, or a file parsed alone searched in its parsed text.
function hitOffset(source: SourceFile, starts: readonly number[], { line, index }: Found): number {
  const dropped = line.line === 1 && line.text.startsWith(BYTE_ORDER_MARK) && !source.text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK.length : 0;
  return (starts[line.line - 1] ?? Number.NaN) + index - dropped;
}

// A hit inside a private name or a quoted, template or numeric name sits past the name's start, the offset a site key
// carries; any other hit starts its own name.
function nameStart(source: SourceFile, offset: number): number {
  const holder = deepestAt(source, offset);
  const named =
    holder !== undefined && (isPrivateIdentifier(holder) || isStringLiteral(holder) || isNoSubstitutionTemplateLiteral(holder) || isNumericLiteral(holder));
  return named ? holder.getStart(source) : offset;
}

function parsedHits(source: SourceFile, file: string, found: readonly Found[], graph: boolean): readonly LiteralHit[] {
  const scope = scopeOf(file, "parsed");
  const starts = lineStartsOf(source.text);
  return found.map((hit) => {
    const { name, line } = hit;
    const offset = hitOffset(source, starts, hit);
    const token = getTokenAtPosition(source, offset);
    const parsed: LiteralHit = {
      name,
      file,
      line: line.line,
      at: `${file}:${String(line.line)}`,
      offset,
      site: nameStart(source, offset),
      graph,
      scope,
      kind: parsedKind(source, offset, token),
    };
    // a held file's tree outlives the search, so its hits keep the token the checker is later asked about
    if (graph) {
      HELD_TOKENS.set(parsed, token);
    }
    return parsed;
  });
}

// Whether a hit can be a real read: a code occurrence other than a declaration, a string or template, a data key, a
// generated file, a file of another type, or a type read in a test. A declaration, a comment, a doc or a data value only
// names the word.
const SAVING: ReadonlySet<HitKind> = new Set<HitKind>(["read", "write", "call", "import-export", "string", "template", "config-key", "generated", "other"]);
const savesRow = (hit: LiteralHit): boolean => SAVING.has(hit.kind) || (hit.kind === "type" && hit.scope === "test");

const offsetKey = (hit: LiteralHit): string | null => (hit.site === null ? null : siteKey({ file: hit.file, position: hit.site }));

/** The key a row's own site is known by, the one a hit there carries: the name starting at `pos` past its trivia, a
 *  private name at its `#` and a quoted name at its quote. `pos` may be a node's full start. */
export const ownSiteKey = (source: SourceFile, file: string, pos: number): string =>
  siteKey({ file, position: nameStart(source, skipTrivia(source.text, pos)) });

/** The word a string, a JSON key or a plugin reads a declaration by, the one to search its name as: an identifier's
 *  text, a quoted or numeric name's value, and for a computed name the member symbol's name, which is the key's value
 *  (`[KEY]` with `KEY = "a"` is `a`). Null for a private name: no string reaches `#x`, so the compile is the whole answer. */
export function* searchedWord(world: NativeWorld, name: Node): APIRequestGenerator<string | null> {
  if (isPrivateIdentifier(name)) {
    return null;
  }
  if (isComputedPropertyName(name)) {
    const member = yield* world.checker.getSymbolAtLocation.gen(name);
    return member?.name ?? name.getText(name.getSourceFile());
  }
  return isIdentifier(name) || isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name) || isNumericLiteral(name)
    ? name.text
    : name.getText(name.getSourceFile());
}

// A common name hits thousands of lines; the row keeps every count and this many hits, the saving ones first.
const KEPT_HITS = 25;

/** One row's literal evidence. A dead row's hits that save nothing are stale mentions its deletion removes or repoints. */
export interface LiteralEvidence {
  /** `0 literal hits over N files` for a row with none; a never-written row with no saving hit adds `no writer`. */
  readonly note: string | null;
  /** Some hit can be a real read, so the row moved from dead to ask. */
  readonly saved: boolean;
  readonly counts: Readonly<Partial<Record<HitKind, number>>>;
  readonly hits: readonly { readonly at: string; readonly kind: HitKind; readonly scope: HitScope }[];
  /** For a never-written row, up to {@link KEPT_HITS} hits that write a key of its name: the writers a person checks. */
  readonly writers: readonly string[];
  /** Hits at the row's own known sites, left out: its declarations and the sites the scan already recorded. */
  readonly own: number;
  /** Code hits left out because the checker resolves them to another declaration of the same name. */
  readonly elsewhere: number;
  /** Some saving hit sits in loaded product data, or in parsed product source as a key or a read of the row's own
   *  declaration, so it can stand for a product read; any other hit only annotates. Those hits lead
   *  {@link LiteralEvidence.hits}. */
  readonly productRead: boolean;
}

/** What the stage did over one run. */
export interface LiteralStage {
  readonly files: number;
  readonly ignored: number;
  /** A wired field's name through the same search: zero hits fails the run, since the search would be broken. */
  readonly control: { readonly key: string; readonly hits: number };
  readonly deadBefore: number;
  readonly deadAfter: number;
  /** Rows moved to ask, counted under each saving kind they hit. */
  readonly movedBy: Readonly<Partial<Record<HitKind, number>>>;
  /** Rows that stay dead with stale mentions to clean up. */
  readonly staleOnly: number;
  /** Hits left out across every searched row because they sit at the row's own known sites. */
  readonly ownHits: number;
  /** Never-written rows the stage searched, by where they ended. */
  readonly neverWritten: { readonly ask: number; readonly dead: number };
  /** Dead rows whose member spans lines: no search can clear them, so they moved to ask unsearched. */
  readonly unsearchable: number;
}

interface StageRow {
  readonly member: string;
  readonly verdict: Verdict;
  /** `file:offset` of the row's declarations and of every site the scan recorded for it, which are no new evidence. */
  readonly known: readonly string[];
  /** The question is a writer rather than a reader. */
  readonly neverWritten: boolean;
}

// One row's hits outside its known sites, and how many sat at them.
function searched(
  search: LiteralSearch,
  member: string,
  { known, declarations }: { readonly known: ReadonlySet<string>; readonly declarations: ReadonlySet<string> },
): { readonly hits: readonly LiteralHit[]; readonly own: number; readonly elsewhere: number } {
  const all = search.hits.get(member) ?? [];
  const outside = all.filter((hit) => {
    const key = offsetKey(hit);
    return key === null || !known.has(key);
  });
  const hits = outside.filter((hit) => {
    const goes = search.resolved.get(hit);
    return goes === undefined || declarations.size === 0 || goes.some((key) => declarations.has(key));
  });
  return { hits, own: all.length - outside.length, elsewhere: outside.length - hits.length };
}

// Each row's hits outside its known sites and off other declarations of its name, and the evidence they make.
function* judged(
  search: LiteralSearch,
  world: NativeWorld,
  rows: readonly Omit<StageRow, "verdict">[],
): APIRequestGenerator<readonly { readonly hits: readonly LiteralHit[]; readonly literal: LiteralEvidence }[]> {
  const declarations = yield* rowDeclarations(world, rows);
  return rows.map((row, at) => {
    const mine = declarations[at] ?? new Set<string>();
    const { hits, own, elsewhere } = searched(search, row.member, { known: new Set(row.known), declarations: mine });
    // A row with no declaration the program holds cannot be told from another member of its name, so any code hit,
    // whole key or loaded data key can be its read, as `searched` keeps every hit for it.
    const names = (hit: LiteralHit): boolean =>
      mine.size === 0
        ? CODE_KINDS.has(hit.kind) || search.keyed.has(hit) || search.productData.has(hit.file)
        : [...(search.resolved.get(hit) ?? []), ...(search.owned.get(hit) ?? [])].some((key) => mine.has(key));
    return { hits, literal: evidenceOf(row, hits, { own, elsewhere, productData: search.productData, names, plugins: search.plugins }, search.files) };
  });
}

/** Each row's evidence from a search that covered its member name: its hits outside its own known sites and off any
 *  other declaration of the name, the ones that can be a real read first, and whether any can, in the product or at
 *  all. The fields literal stage and the delete trial judge a row by it; `world` is the program the search read. */
export const rowsEvidence = (search: LiteralSearch, world: NativeWorld, rows: readonly Omit<StageRow, "verdict">[]): readonly LiteralEvidence[] =>
  (world.batch([judged(search, world, rows)])[0] ?? []).map(({ literal }) => literal);

function evidenceOf(
  row: Omit<StageRow, "verdict">,
  hits: readonly LiteralHit[],
  {
    own,
    elsewhere,
    productData,
    names,
    plugins,
  }: {
    readonly own: number;
    readonly elsewhere: number;
    readonly productData: ReadonlySet<string>;
    /** Whether a hit names the row's own declaration: the checker resolves it there, or it is a read or a data key
     *  whose receiver's type has the row's member of that name. */
    readonly names: (hit: LiteralHit) => boolean;
    readonly plugins: PluginSources;
  },
  files: number,
): LiteralEvidence {
  const saving = hits.filter(savesRow);
  const holding = saving.filter(
    (hit) => ((hit.offset !== null && (isProduction(hit.file, plugins) || hit.file.startsWith(SNAP_SOURCE))) || productData.has(hit.file)) && names(hit),
  );
  const empty = hits.length === 0 ? `0 literal hits over ${String(files)} files` : null;
  const unwritten = row.neverWritten && saving.length === 0 ? `no writer and 0 saving literal hits over ${String(files)} files` : null;
  return {
    note: unwritten ?? empty,
    saved: saving.length > 0,
    counts: countKinds(hits),
    hits: [...holding, ...saving.filter((hit) => !holding.includes(hit)), ...hits.filter((hit) => !savesRow(hit))]
      .slice(0, KEPT_HITS)
      .map(({ at, kind, scope }) => ({ at, kind, scope })),
    writers: row.neverWritten
      ? hits
          .filter((hit) => hit.kind === "write")
          .slice(0, KEPT_HITS)
          .map((hit) => hit.at)
      : [],
    own,
    elsewhere,
    productRead: holding.length > 0,
  };
}

function countKinds(hits: readonly LiteralHit[]): Partial<Record<HitKind, number>> {
  const counts: Partial<Record<HitKind, number>> = {};
  for (const { kind } of hits) {
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

/** Search every dead row's member name over the tracked tree and move a row with a hit that can be a read to ask. A
 *  row's own known sites are no hit: the stage looks for what the scan missed. A dead row whose member spans lines
 *  moves to ask unsearched, since no search can clear it. Null stage for a root with no
 *  git index, which leaves every row as it was. `readPlugins` is the run's one read of the plugin sources, when it made
 *  one. */
export function literalStage<Row extends StageRow>(place: StageAt, rows: readonly Row[], control: StageControl): Staged<Row> {
  const resolver = literalSession(place.root, place.world, place.readPlugins).resolver();
  const [staged] = place.world.batch([literalStageOf(place, { rows, control }, resolver)]);
  if (staged === undefined) {
    throw new Error("literal stage: the batch settled no stage");
  }
  return staged;
}

/** Where a {@link literalStage} searches: the tree, its program, and the run's one read of the plugin sources. */
interface StageAt {
  readonly root: string;
  readonly world: NativeWorld;
  readonly readPlugins?: () => PluginSources;
}

/** The wired row a {@link literalStage} proves its search on: a hit outside its declaration must turn up. */
interface StageControl {
  readonly key: string;
  readonly member: string;
  readonly known: readonly string[];
}

/** Each row with its literal evidence, and the stage's totals; null stage for a root with no git index. */
interface Staged<Row extends StageRow> {
  readonly rows: readonly (Row & { readonly literal: LiteralEvidence | null })[];
  readonly stage: LiteralStage | null;
}

/** {@link literalStage} inside a request generator, resolving through `resolver`, which the caller builds before its
 *  batch. */
export function* literalStageOf<Row extends StageRow>(
  place: StageAt,
  { rows, control }: { readonly rows: readonly Row[]; readonly control: StageControl },
  resolver: Resolver,
): APIRequestGenerator<Staged<Row>> {
  const { world } = place;
  const unsearchable = new Set(rows.filter((row) => row.verdict === DEAD && !isLiteralName(row.member)));
  const dead = rows.filter((row) => row.verdict === DEAD && !unsearchable.has(row));
  const search = yield* searchLiteralsOf(place, [control.member, ...dead.map((row) => row.member)], resolver);
  if (search === null) {
    return { rows: rows.map((row) => ({ ...row, literal: null })), stage: null };
  }
  const controlHits = searched(search, control.member, { known: new Set(control.known), declarations: new Set() }).hits.filter(savesRow).length;
  if (controlHits === 0) {
    throw new Error(`literal stage: the wired control ${control.key} has no hit outside its declaration, so the search is broken`);
  }
  const movedBy: Partial<Record<HitKind, number>> = {};
  let staleOnly = 0;
  let ownHits = 0;
  const verdicts = new Map(dead.map((row, at) => [row, at]));
  const judgedDead = yield* judged(search, world, dead);
  const staged = rows.map((row) => {
    if (unsearchable.has(row)) {
      return { ...row, verdict: ASK, literal: null };
    }
    const at = verdicts.get(row);
    const found = at === undefined ? undefined : judgedDead[at];
    if (found === undefined) {
      return { ...row, literal: null };
    }
    const { hits, literal } = found;
    ownHits += literal.own;
    for (const kind of new Set(hits.filter(savesRow).map((hit) => hit.kind))) {
      movedBy[kind] = (movedBy[kind] ?? 0) + 1;
    }
    if (!literal.saved && hits.length > 0) {
      staleOnly++;
    }
    return { ...row, verdict: literal.saved ? ASK : row.verdict, literal };
  });
  const unwritten = staged.filter((row) => row.neverWritten && row.literal !== null);
  return {
    rows: staged,
    stage: {
      files: search.files,
      ignored: search.ignored,
      control: { key: control.key, hits: controlHits },
      deadBefore: dead.length + unsearchable.size,
      deadAfter: staged.filter((row) => row.verdict === DEAD).length,
      movedBy,
      staleOnly,
      ownHits,
      neverWritten: { ask: unwritten.filter((row) => row.verdict === ASK).length, dead: unwritten.filter((row) => row.verdict === DEAD).length },
      unsearchable: unsearchable.size,
    },
  };
}

const JSON_FLAG = "--json";
// An argument that starts like a flag is one, never a name to search.
const FLAG_PREFIX = "--";
const ROOT_FLAG = /^--root=(.+)$/u;
/** The `hits` verb's usage line, which run.ts prints with the others. */
export const HITS_USAGE = "pnpm unwired hits <name...> [--root=<dir>] [--json]";

type KindCounts = Readonly<Record<HitKind, number>>;

/** One name's hits with its totals per kind, over the whole tree and per scope. */
interface NameHits {
  readonly name: string;
  readonly total: number;
  readonly kinds: KindCounts;
  readonly scopes: Readonly<Record<HitScope, KindCounts>>;
  readonly hits: readonly LiteralHit[];
}

/** What `pnpm unwired hits` reports. */
export interface HitsReport {
  /** Tracked files the search covered. */
  readonly scanned: number;
  readonly ignored: number;
  readonly names: readonly NameHits[];
}

function kindCounts(hits: readonly LiteralHit[]): KindCounts {
  const count = (kind: HitKind): number => hits.filter((hit) => hit.kind === kind).length;
  return {
    read: count("read"),
    write: count("write"),
    call: count("call"),
    type: count("type"),
    declaration: count("declaration"),
    keyword: count("keyword"),
    "import-export": count("import-export"),
    string: count("string"),
    template: count("template"),
    jsdoc: count("jsdoc"),
    comment: count("comment"),
    doc: count("doc"),
    "config-key": count("config-key"),
    "config-value": count("config-value"),
    generated: count("generated"),
    other: count("other"),
  };
}

function scopeCounts(hits: readonly LiteralHit[]): Readonly<Record<HitScope, KindCounts>> {
  const of = (scope: HitScope): KindCounts => kindCounts(hits.filter((hit) => hit.scope === scope));
  return { product: of("product"), test: of("test"), tooling: of("tooling"), docs: of("docs") };
}

/** The hits report for `names` over `root`'s tracked tree, or null for a root with no git index. */
export function hitsReport(root: string, world: NativeWorld, names: readonly string[]): HitsReport | null {
  const search = searchLiterals(root, world, names);
  if (search === null) {
    return null;
  }
  return {
    scanned: search.files,
    ignored: search.ignored,
    names: [...search.hits].map(([name, hits]) => ({
      name,
      total: hits.length,
      kinds: kindCounts(hits),
      scopes: scopeCounts(hits),
      hits,
    })),
  };
}

const nonZero = (counts: KindCounts): string =>
  HIT_KINDS.filter((kind) => counts[kind] > 0)
    .map((kind) => `${kind}=${String(counts[kind])}`)
    .join(" ");

function parseHits(argv: readonly string[]): { readonly names: readonly string[]; readonly root: string; readonly json: boolean } {
  const names: string[] = [];
  let root = process.cwd();
  let json = false;
  for (const arg of argv) {
    const rooted = ROOT_FLAG.exec(arg)?.[1];
    if (arg === JSON_FLAG) {
      json = true;
    } else if (rooted !== undefined) {
      root = rooted;
    } else if (isLiteralName(arg) && !arg.startsWith(FLAG_PREFIX)) {
      names.push(arg);
    } else {
      throw new UsageError(`${JSON.stringify(arg)}: not a name (text on one line) or a flag\nusage: ${HITS_USAGE}`);
    }
  }
  if (names.length === 0) {
    throw new UsageError(`hits needs at least one name\nusage: ${HITS_USAGE}`);
  }
  return { names, root: resolve(root), json };
}

/** `pnpm unwired hits`: every hit of each name, one per line as kind, scope, `file:line` and name, then each name's totals
 *  per kind and per scope and the scanned-file count; `--json` writes the {@link HitsReport} instead. */
export function runHits(argv: readonly string[], log: (line: string) => void): number {
  const { names, root, json } = parseHits(argv);
  using world = openGraphWorld(root);
  const report = hitsReport(root, world, names);
  if (report === null) {
    throw new UsageError(`${root}: no git index, so there is no tracked tree to search`);
  }
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 1)}\n`);
    return EXIT.clean;
  }
  for (const { hits } of report.names) {
    for (const hit of hits) {
      process.stdout.write(`${hit.kind}\t${hit.scope}\t${hit.at}\t${hit.name}\n`);
    }
  }
  for (const { name, total, kinds, scopes } of report.names) {
    process.stdout.write(`${name}: total=${String(total)} ${nonZero(kinds)}\n`);
    for (const scope of HIT_SCOPES) {
      const line = nonZero(scopes[scope]);
      if (line !== "") {
        process.stdout.write(`  ${scope}: ${line}\n`);
      }
    }
  }
  log(`scanned=${String(report.scanned)} tracked files ignored=${String(report.ignored)} names=${String(names.length)}`);
  return EXIT.clean;
}
