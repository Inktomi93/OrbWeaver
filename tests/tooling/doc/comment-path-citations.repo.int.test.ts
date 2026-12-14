// Every cite a code comment or a law document carries resolves, in the grammar `.claude/rules/comments.md` states and
// `tooling/src/eslint/cites.ts` implements. A repo path, a Markdown doc or a test file names a tracked file; a decision
// names an ADR file or the reserved window `docs/adr/README.md` rules; a doc section names a heading or numbered item
// that doc carries; a lint rule id names a rule the composed ESLint
// config or Biome's schema holds; a TSDoc link names a declared symbol; an enforcement claim names a checker that exists.
// Comments are read by each language's own parser: the TypeScript scanner's comment ranges for scripts, PostCSS comment
// nodes (through stylelint) for sheets. A cite inside a string literal or JSX text is a fixture or copy, never a citation.
// A law document also cites a directory-qualified path from the repo root, so a moved file turns its citation red. A
// curated or measured capability row's `evidence.cite` is read as a comment of its row file, since the explain view shows it.

import { execFileSync } from "node:child_process";
import { basename, dirname, extname, join, posix } from "node:path";
import { execPath } from "node:process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import type { SourceFile } from "@typescript/native/ast";
import { isExportDeclaration, isNamedExports, isStringLiteral } from "@typescript/native/ast";
import extractDepcruiseConfig from "dependency-cruiser/config-utl/extract-depcruise-config";
import type { Rule } from "stylelint";
import stylelint from "stylelint";
import ts from "typescript";
import { describe } from "vitest";
import { z } from "zod";
import eslintConfig from "../../../eslint.config.ts";
import stylelintConfig from "../../../stylelint.config.ts";
import type { Cite, SymbolCite } from "../../../tooling/src/eslint/cites.ts";
import {
  BARE,
  CITED_EXT,
  checkerCites,
  citesIn,
  enforcementClaims,
  FILE_NAME,
  foldLineComments,
  isCheckerSource,
  LINE_CITE,
  LINE_CITED_FILE,
  LINE_CONTINUATION,
  LINE_WORDS,
  NON_LITERAL,
  RELATIVE,
  ROOTED,
  SECTION_SIGN,
  symbolCitesIn,
  URL_RE,
} from "../../../tooling/src/eslint/cites.ts";
import { codeBlockLines, markdownSections } from "../../../tooling/src/floor/prose/markdown-structure.ts";
import { LEDGER_FILE, NativeWorld, readLedger, spelledMembers, topLevelDeclarations } from "../../../tooling/src/unwired/index.ts";
import type { BiomeConfig } from "../_biome-config.ts";
import { parseBiomeConfig } from "../_biome-config.ts";
import type { Source, Span, Tracked } from "./_sources.ts";
import { LAW_DOC, MARKDOWN, REPO_ROOT, ROOT_CONFIG, readFromRepo, SCRIPT_KINDS, scriptComments, trackedFiles, VENDORED } from "./_sources.ts";

const SCANNED_ROOTS = ["packages", "tooling", "tests", "scripts", ".github", "docker", ".claude/hooks"] as const;
// A codemod fixture is the codemod's input and expected output, a tree of its own: its comment paths name files of that
// tree, which the codemod rewrites, never files of the repository.
const CODEMOD_FIXTURES = /^tooling\/src\/codemods\/[^/]+\/tests[^/]*\//u;
// A tsconfig anywhere is JSONC, and its comments explain a compiler world.
const TSCONFIG = /(?:^|\/)tsconfig[\w.-]*\.json$/u;
// The image recipe has no extension; its comments are `#` lines.
const DOCKERFILE = "Dockerfile";
// A hook runs in the harness and names the harness's own runtime files, such as the memory index, by bare name, so only its rooted and
// relative paths cite the repository.
const HOOKS = ".claude/hooks/";
const JSONC_EXT = ".json";
const CSS_EXT = ".css";
const HASH_COMMENT_EXTS = new Set([".sh", ".yaml", ".yml"]);
// A path with a directory that is neither rooted nor relative: in a law document it must be written from the repo root.
const UNROOTED = new RegExp(
  String.raw`(?<![\w./*@+-])(?!(?:docs|packages|tooling|tests|scripts|docker|\.claude|\.github|legacy-source)\/)[\w+-][\w.+-]*\/[\w./+@-]*\w\.${CITED_EXT}(?![\w*{/-])`,
  "gu",
);
// A quoted literal in a law document is a code or config sample (an export map, an import call), resolved by its own package.
const QUOTED = /"[^"\n]*"/gu;
// Any of the three, to skip a file that names no path outside its module specifiers before parsing it.
const ANY_PATH = new RegExp([ROOTED.source, RELATIVE.source, BARE.source].join("|"), "u");
const MODULE_SPECIFIER = /(?:\bfrom|\bimport\s*\(?)\s*["'][^"'\n]*["']/gu;

/** Every comment in a sheet, from the PostCSS tree stylelint parses, through a rule that only collects. */
async function sheetComments(source: Source): Promise<Span[]> {
  const comments: Span[] = [];
  const collect: Rule = () => (root) => {
    root.walkComments((node) => {
      comments.push({ line: node.source?.start?.line ?? 0, text: node.text });
    });
  };
  collect.ruleName = "orb-test/collect-comments";
  collect.messages = {};
  collect.meta = { url: "" };
  await stylelint.lint({
    code: source.text,
    codeFilename: join(REPO_ROOT, source.path),
    config: { plugins: [stylelint.createPlugin(collect.ruleName, collect)], rules: { [collect.ruleName]: true } },
    configBasedir: REPO_ROOT,
  });
  return comments;
}

function hashComments(source: Source): Span[] {
  return source.text.split("\n").flatMap((line, index) => (line.includes("#") ? [{ line: index + 1, text: line.slice(line.indexOf("#")) }] : []));
}

function commentsOf(source: Source): Promise<Span[]> {
  const ext = extname(source.path);
  if (ext === MARKDOWN) {
    return Promise.resolve([{ line: 1, text: source.text.replaceAll(QUOTED, " ") }]);
  }
  const kind = SCRIPT_KINDS[ext];
  if (ext === CSS_EXT) {
    return sheetComments(source);
  }
  if (kind !== undefined) {
    return Promise.resolve(scriptComments(source, kind));
  }
  if (ext === JSONC_EXT) {
    return Promise.resolve(scriptComments(source, ts.ScriptKind.JSON));
  }
  return Promise.resolve(HASH_COMMENT_EXTS.has(ext) || basename(source.path) === DOCKERFILE ? hashComments(source) : []);
}

/** Each path a comment names that is not a tracked file, as `file:line token`. */
async function staleCitations(sources: readonly Source[], tracked: Tracked): Promise<readonly string[]> {
  const findings: string[] = [];
  for (const source of sources) {
    for (const comment of await commentsOf(source)) {
      comment.text.split("\n").forEach((text, offset) => {
        const line = text.replaceAll(URL_RE, " ");
        const hits = [
          ...[...line.matchAll(ROOTED)].map(([token]) => ({ token, present: tracked.paths.has(token) })),
          ...[...line.matchAll(RELATIVE)].map(([token]) => ({ token, present: tracked.paths.has(posix.join(dirname(source.path), token)) })),
          ...(source.path.startsWith(HOOKS) ? [] : [...line.matchAll(BARE)]).map(([token]) => ({ token, present: tracked.basenames.has(token) })),
          ...(extname(source.path) === MARKDOWN ? [...line.matchAll(UNROOTED)].map(([token]) => ({ token, present: tracked.paths.has(token) })) : []),
        ];
        for (const hit of hits.filter(({ token, present }) => !(present || NON_LITERAL.test(token)))) {
          findings.push(`${source.path}:${String(comment.line + offset)} ${hit.token}`);
        }
      });
    }
  }
  return findings;
}

// The capability rows whose `evidence.cite` the explain view shows a user: a repo path in one names a file as a comment's
// does, and a vendor URL is stripped before the path grammar reads the line.
const EVIDENCE_ROOTS = ["packages/inference/src/capability/sources/curated/", "packages/inference/src/capability/sources/measured/"] as const;
const CITE_KEY = "cite";

/** The text a string expression holds: a literal, a same-file constant, or a template or `+` of those; `undefined` for
 *  any other spelling. */
function stringValue(node: ts.Expression, constants: ReadonlyMap<string, ts.Expression>): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isIdentifier(node)) {
    const initializer = constants.get(node.text);
    return initializer === undefined ? undefined : stringValue(initializer, constants);
  }
  if (ts.isTemplateExpression(node)) {
    const spans = node.templateSpans.map((span) => [stringValue(span.expression, constants), span.literal.text] as const);
    return spans.some(([value]) => value === undefined) ? undefined : `${node.head.text}${spans.map(([value, tail]) => `${value ?? ""}${tail}`).join("")}`;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [stringValue(node.left, constants), stringValue(node.right, constants)];
    return left === undefined || right === undefined ? undefined : `${left}${right}`;
  }
  return ts.isParenthesizedExpression(node) ? stringValue(node.expression, constants) : undefined;
}

/** A row file's evidence cites as a comment source: each cite on the line the row states it, so a finding names the row. A
 *  cite built from constants is read through them; any other spelling is refused, because an unread cite passes. */
function evidenceSource(source: Source): Source {
  const file = ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true);
  const constants = new Map<string, ts.Expression>();
  const cites: { readonly line: number; readonly node: ts.Expression }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      constants.set(node.name.text, node.initializer);
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === CITE_KEY) {
      cites.push({ line: file.getLineAndCharacterOfPosition(node.initializer.getStart(file)).line, node: node.initializer });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const lines = source.text.split("\n").map(() => "");
  for (const { line, node } of cites) {
    const text = stringValue(node, constants);
    if (text === undefined) {
      throw new Error(`${source.path}:${String(line + 1)} spells its cite in a form this reader cannot resolve: ${node.getText(file)}`);
    }
    lines[line] = `${lines[line] ?? ""} // ${text.replaceAll("\n", " ")}`;
  }
  return { path: source.path, text: lines.join("\n") };
}

/** The evidence cites of every tracked capability row file. */
function evidenceSources(tracked: Tracked, read: (path: string) => string = readFromRepo): Source[] {
  return [...tracked.paths]
    .filter((path) => EVIDENCE_ROOTS.some((root) => path.startsWith(root)) && extname(path) === ".ts")
    .map((path) => evidenceSource({ path, text: read(path) }));
}

/** Whether a tracked file's comments are read: a root config, a tsconfig, the image recipe, or a script, sheet or hash-comment
 *  file under a scanned root. */
const hasReadComments = (path: string): boolean =>
  ROOT_CONFIG.test(path) ||
  TSCONFIG.test(path) ||
  path === DOCKERFILE ||
  (SCANNED_ROOTS.some((root) => path.startsWith(`${root}/`)) &&
    !path.startsWith(VENDORED) &&
    !CODEMOD_FIXTURES.test(path) &&
    (SCRIPT_KINDS[extname(path)] !== undefined || extname(path) === CSS_EXT || HASH_COMMENT_EXTS.has(extname(path))));

/** Every tracked source under the scanned roots or among the root config files, in a language this reads, that names a
 *  path anywhere in its text. */
function candidateSources(tracked: Tracked, read: (path: string) => string = readFromRepo): Source[] {
  return [...tracked.paths]
    .filter((path) => LAW_DOC.test(path) || hasReadComments(path))
    .map((path) => ({ path, text: read(path) }))
    .filter((source) => ANY_PATH.test(source.text.replaceAll(MODULE_SPECIFIER, "")));
}

// ── decisions, rule ids, links and enforcement claims ───────────────────────────────────────────────────────────────

const CITE_ROOTS = ["packages/", "tooling/", "tests/", "scripts/"] as const;
const ADR_FILE = /^docs\/adr\/(\d{4})-[^/]+\.md$/u;
const ADR_INDEX = "docs/adr/README.md";
// The window `docs/adr/README.md` reserves for rolled-back rulings whose surviving code still cites them.
const RESERVED_WINDOW = /\bD(\d+)–D(\d+) are reserved\b/u;
const BIOME_BIN = "node_modules/@biomejs/biome/bin/biome";
const BIOME_CONFIG = "biome.json";
const BIOME_ENABLED_HEADING = "Enabled rules:";
const BIOME_ENABLED_RULE = /^ {4}([a-zA-Z0-9]+)\/([a-zA-Z0-9]+)$/gmu;
const BIOME_NAMESPACE = "lint";
const BIOME_GROUP_SETTINGS = new Set(["preset", "recommended", "all"]);
const OFF = "off";
const ROOT_MANIFEST = "package.json";
const WORKSPACE_MANIFEST = /^(?:packages\/[^/]+|tooling)\/package\.json$/u;
const TYPESCRIPT = /\.tsx?$/u;
const CRUISER_CONFIG = ".dependency-cruiser.ts";
const VIRTUAL_PROBE = join(REPO_ROOT, "cite-globals-probe.ts");

/** Every name a cite can resolve to, each read from the file or tool that owns it. */
interface Universe {
  readonly tracked: Tracked;
  readonly directories: ReadonlySet<string>;
  readonly minted: ReadonlySet<number>;
  readonly reserved: { readonly from: number; readonly to: number };
  readonly scripts: ReadonlySet<string>;
  /** Every script any workspace `package.json` declares: a script named without `pnpm` may run in a package. */
  readonly workspaceScripts: ReadonlySet<string>;
  readonly lintNamespaces: ReadonlySet<string>;
  readonly lintRules: ReadonlySet<string>;
  /** Biome's groups, each with its rule names. */
  readonly biome: ReadonlyMap<string, ReadonlySet<string>>;
  /** A checker named alone: a dependency-cruiser rule, an ESLint or stylelint rule without its namespace, a test file's stem. */
  readonly checkerNames: ReadonlySet<string>;
  readonly symbols: ReadonlySet<string>;
  /** Each law doc's path by its stem, the bare name a section cite may give it (`Spine-Testing`). */
  readonly lawDocs: ReadonlyMap<string, string>;
  /** The section numbers a tracked Markdown doc carries, each with how many headings and numbered items carry it. */
  readonly anchorsOf: (path: string) => ReadonlyMap<string, number>;
}

const LAW_DIR = "docs/law/";
// A heading's own number, `8.` or `§1` or `6a.`, opens its text.
const HEADING_NUMBER = /^§?\s?(\d+(?:\.\d+)*[a-z]?)(?=[.)\s:]|$)/u;
// A heading may also carry the number another doc's numbering gave it: "String-union dispatch (spine §7.5)".
const HEADING_ALIAS = /§\s?(\d+(?:\.\d+)*[a-z]?)/gu;

/** The section numbers a Markdown doc carries: each heading's own number, each `§` number its text names, and
 *  `<heading>.<item>` for a top-level numbered item under a numbered heading. A number counts once per heading or
 *  item that carries it. */
const headingNumbers = (title: string): string[] =>
  [HEADING_NUMBER.exec(title)?.[1], ...[...title.matchAll(HEADING_ALIAS)].map((match) => match[1])].flatMap((number) => (number === undefined ? [] : [number]));

function markdownAnchors(text: string): Map<string, number> {
  const anchors = new Map<string, number>();
  const carry = (number: string): void => {
    anchors.set(number, (anchors.get(number) ?? 0) + 1);
  };
  for (const { heading, numberedItems } of markdownSections(text)) {
    // The H1 is the doc's title: a section number it names is a cross-reference to the body, never a second home.
    if (heading.depth === 1) {
      continue;
    }
    for (const number of new Set(headingNumbers(heading.text))) {
      carry(number);
    }
    const own = HEADING_NUMBER.exec(heading.text)?.[1];
    for (const item of own === undefined ? [] : numberedItems) {
      carry(`${own}.${String(item)}`);
    }
  }
  return anchors;
}

// The one item of a list, or undefined when it holds none or several.
const only = (items: readonly string[]): string | undefined => (items.length === 1 ? items[0] : undefined);

/** The tracked doc a section cite names: a path as `path` cites resolve, a bare doc name preferring the law tree, or a
 *  law doc's stem or the unique stem it opens (`Core-0`). `undefined` when the spelling names no doc here. */
function sectionDoc(doc: string, citer: string, universe: Universe): string | undefined {
  const { paths } = universe.tracked;
  if (!doc.endsWith(MARKDOWN)) {
    return universe.lawDocs.get(doc) ?? universe.lawDocs.get(only([...universe.lawDocs.keys()].filter((stem) => stem.startsWith(`${doc}-`))) ?? "");
  }
  if (doc.includes("/")) {
    return [doc, posix.join(dirname(citer), doc)].find((path) => paths.has(path));
  }
  const named = [...paths].filter((path) => basename(path) === doc);
  return named.find((path) => path.startsWith(LAW_DIR)) ?? only(named);
}

/** Whether a stem opens the names of several law docs and names none whole (`Spine` before `Spine-Testing`). */
const ambiguousStem = (stem: string, universe: Universe): boolean =>
  !(stem.endsWith(MARKDOWN) || universe.lawDocs.has(stem)) && [...universe.lawDocs.keys()].filter((name) => name.startsWith(`${stem}-`)).length > 1;

/** Whether a section cite's doc carries its number in exactly one heading or item, or `undefined` when the doc spelling
 *  names no tracked doc. A stem that opens several law docs, and a number two headings or items carry, are refused: the
 *  reader cannot tell which doc or section it cites. */
function resolvesSection(token: string, citer: string, universe: Universe): boolean | undefined {
  const at = token.lastIndexOf(SECTION_SIGN);
  const spelling = token.slice(0, at);
  if (ambiguousStem(spelling, universe)) {
    return false;
  }
  const doc = sectionDoc(spelling, citer, universe);
  return doc === undefined ? undefined : universe.anchorsOf(doc).get(token.slice(at + SECTION_SIGN.length)) === 1;
}

/** The part of a composed ESLint block a rule cite reads: the plugins it loads and the rules it sets. */
interface EslintBlock {
  readonly plugins?: Readonly<Record<string, unknown>>;
  readonly rules?: Readonly<Record<string, unknown>>;
}

/** A citing file and the comment spans, or for a law document the whole text, it cites from. */
interface CitingFile {
  readonly path: string;
  readonly spans: readonly Span[];
}

/** Each decision number an ADR file carries; the id is read from the file name, never from prose. */
const mintedDecisions = (tracked: Tracked): Set<number> =>
  new Set([...tracked.paths].flatMap((path) => (ADR_FILE.exec(path)?.[1] === undefined ? [] : [Number(ADR_FILE.exec(path)?.[1])])));

function reservedWindow(index: string): Universe["reserved"] {
  const match = RESERVED_WINDOW.exec(index);
  return { from: Number(match?.[1] ?? Number.NaN), to: Number(match?.[2] ?? Number.NaN) };
}

/** The Biome rules the composed configuration turns on for at least one file, by group. Biome itself lists the root
 *  configuration's enabled rules, preset members included (`biome rage --linter`); an override adds what it turns on. */
function biomeEnabled(rage: string, config: BiomeConfig): Map<string, Set<string>> {
  const listed = [...rage.slice(rage.indexOf(BIOME_ENABLED_HEADING)).matchAll(BIOME_ENABLED_RULE)].map(([, group = "", rule = ""]) => [group, rule] as const);
  const enabled = new Map<string, Set<string>>();
  for (const [group, rule] of [...listed, ...overrideRules(config)]) {
    enabled.set(group, (enabled.get(group) ?? new Set<string>()).add(rule));
  }
  return enabled;
}

const biomeLevel = (setting: unknown): unknown => (typeof setting === "object" && setting !== null && "level" in setting ? setting.level : setting);

/** Each `[group, rule]` an override turns on. */
const overrideRules = (config: BiomeConfig): (readonly [string, string])[] =>
  (config.overrides ?? []).flatMap((override) =>
    Object.entries(override.linter?.rules ?? {}).flatMap(([group, rules]) =>
      Object.entries(typeof rules === "object" && rules !== null ? rules : {}).flatMap(([rule, setting]) =>
        BIOME_GROUP_SETTINGS.has(rule) || biomeLevel(setting) === OFF ? [] : [[group, rule] as const],
      ),
    ),
  );

const readBiomeRage = (): string =>
  execFileSync(execPath, [join(REPO_ROOT, BIOME_BIN), "rage", "--linter"], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

// An ESLint severity, alone or as the head of an options tuple.
const eslintOn = (setting: unknown): boolean => {
  const severity: unknown = Array.isArray(setting) ? setting[0] : setting;
  return severity !== OFF && severity !== 0;
};

/** Every ESLint rule id some block of the composed config turns on, and every plugin namespace it loads. A rule a plugin
 *  registers but no block turns on enforces nothing, so a cite of it is dead. */
function eslintRuleIds(config: readonly EslintBlock[]): { readonly namespaces: Set<string>; readonly rules: Set<string> } {
  const namespaces = new Set(config.flatMap((block) => Object.keys(block.plugins ?? {})));
  const rules = new Set(config.flatMap((block) => Object.entries(block.rules ?? {}).flatMap(([rule, setting]) => (eslintOn(setting) ? [rule] : []))));
  return { namespaces, rules };
}

/** Every stylelint rule some block of the config turns on; `null` turns a rule off. */
function stylelintRuleIds(): string[] {
  return [stylelintConfig, ...(stylelintConfig.overrides ?? [])].flatMap((block) =>
    Object.entries(block.rules ?? {}).flatMap(([rule, setting]) => (setting === null || (Array.isArray(setting) && setting[0] === null) ? [] : [rule])),
  );
}

/** The names the TypeScript and DOM libs and `@types/node` declare globally, read off a checker over one empty file. */
function libGlobals(): Set<string> {
  const options: ts.CompilerOptions = {
    lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
    types: ["node"],
    typeRoots: [join(REPO_ROOT, "node_modules/@types")],
    noEmit: true,
  };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version): ts.SourceFile | undefined =>
    name === VIRTUAL_PROBE ? ts.createSourceFile(name, "export {};\n", version) : read(name, version);
  const program = ts.createProgram([VIRTUAL_PROBE], options, host);
  const probe = program.getSourceFile(VIRTUAL_PROBE);
  return probe === undefined
    ? new Set()
    : new Set(
        program
          .getTypeChecker()
          .getSymbolsInScope(probe, ts.SymbolFlags.All)
          .map(({ name }) => name),
      );
}

const isNode = (value: unknown): value is ts.Node => typeof value === "object" && value !== null && "kind" in value && "pos" in value;

/** Every name a declaration in the scanned scripts carries, at any depth: the program's symbols a link may name. */
function declaredNames(sources: readonly Source[]): Set<string> {
  const names = new Set<string>();
  for (const source of sources) {
    const visit = (node: ts.Node): void => {
      // The public API has no named-declaration guard; every named declaration carries its name node as `name`.
      const name = "name" in node ? node.name : undefined;
      if (isNode(name) && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name))) {
        names.add(name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, false, SCRIPT_KINDS[extname(source.path)]));
  }
  return names;
}

/** Every directory a tracked file sits below, spelled with its trailing slash. */
const directoriesOf = (paths: Iterable<string>): Set<string> =>
  new Set(
    [...paths].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, depth, parts) => `${parts.slice(0, depth + 1).join("/")}/`),
    ),
  );

// A link may name a call, `{@link run()}`: the symbol is the part before its parameters.
const beforeCall = (token: string): string => token.split("(")[0] ?? token;

/** Whether a cite names something that exists, or `undefined` when its spelling is not a cite of that kind here: a
 *  `domain/chat` directory in rule-id shape, or a link to a URL. */
function resolves(cite: Cite, citer: string, universe: Universe): boolean | undefined {
  switch (cite.kind) {
    case "path":
      return cite.token.startsWith(".")
        ? universe.tracked.paths.has(posix.join(dirname(citer), cite.token))
        : universe.tracked.paths.has(cite.token) || (!cite.token.includes("/") && universe.tracked.basenames.has(cite.token));
    case "directory":
      return universe.directories.has(cite.token);
    case "decision": {
      const id = Number(cite.token.slice(1));
      return universe.minted.has(id) || (id >= universe.reserved.from && id <= universe.reserved.to);
    }
    case "section":
      return resolvesSection(cite.token, citer, universe);
    case "script":
      return universe.scripts.has(cite.token);
    case "task":
      return universe.workspaceScripts.has(cite.token);
    case "rule": {
      const [namespace = "", group = "", rule] = cite.token.split("/");
      if (namespace === BIOME_NAMESPACE) {
        const rules = universe.biome.get(group);
        return rules !== undefined && (rule === undefined || rules.has(rule));
      }
      const scope = cite.token.slice(0, cite.token.lastIndexOf("/"));
      return universe.lintNamespaces.has(scope) ? universe.lintRules.has(cite.token) : undefined;
    }
    case "biome":
      return [...universe.biome.values()].some((rules) => rules.has(cite.token));
    case "name":
      return universe.checkerNames.has(cite.token);
    case "link": {
      if (/^https?:/u.test(cite.token)) {
        return undefined;
      }
      // A package-qualified target (`pkg#Symbol`) is resolved by its symbol; each dotted member must be declared too.
      const target = beforeCall(cite.token.slice(cite.token.lastIndexOf("#") + 1));
      return target.split(/[.~]/u).every((part) => part === "" || universe.symbols.has(part));
    }
  }
}

// The kinds every comment and law line is held to. A Biome or checker name alone is read only inside a claim, where it
// names a checker: elsewhere `useState` and a kebab id are code.
const RESOLVED_EVERYWHERE = new Set<Cite["kind"]>(["directory", "decision", "section", "rule", "link"]);

/** Each decision, rule id or link a comment or law line carries that names nothing, as `file:line token`. */
function deadCites(spans: readonly CitingFile[], universe: Universe): string[] {
  return spans.flatMap(({ path, spans: lines }) =>
    lines.flatMap(({ line, text }) =>
      text.split("\n").flatMap((part, offset) =>
        citesIn(part)
          .filter((cite) => RESOLVED_EVERYWHERE.has(cite.kind) && resolves(cite, path, universe) === false)
          .map(({ token }) => `${path}:${String(line + offset)} ${token}`),
      ),
    ),
  );
}

/** Each comment sentence that claims a checker holds a fact and names no checker that exists, as `file:line sentence`. */
function unbackedClaims(sources: readonly CitingFile[], universe: Universe): string[] {
  return sources.flatMap(({ path, spans }) =>
    spans.flatMap(({ line, text }) =>
      enforcementClaims(text, isCheckerSource(path))
        .filter(({ sentence }) => !checkerCites(sentence).some((cite) => resolves(cite, path, universe) === true))
        .map(({ sentence, line: offset }) => `${path}:${String(line + offset)} ${sentence}`),
    ),
  );
}

/** A script's comments as the claim rule reads them: a run of `//` lines is one span. */
const commentSpans = (source: Source): Span[] => foldLineComments(scriptComments(source, SCRIPT_KINDS[extname(source.path)] ?? ts.ScriptKind.TS));

// The review ledger's deliberate cites are strings a reader takes as cited rulings. They are read as comments of the
// ledger's TypeScript reader beside it, since a comment reader parses by extension and the ledger is JSON lines; a
// relative cite resolves from the same directory either way.
const DELIBERATE_HOME = LEDGER_FILE.replace(/\.jsonl$/u, ".ts");
// The cite of every deliberate entry of the review ledger, in the ledger's own order.
const LEDGER_CITES = readLedger(REPO_ROOT).flatMap((entry) => (entry.verdict === "deliberate" ? [entry.cite] : []));

/** Each deliberate entry's reason as a comment of the list's home, one line per entry, so its decisions, sections and
 *  paths resolve as a comment's do. */
const reasonSource = (cites: readonly string[]): Source => ({ path: DELIBERATE_HOME, text: cites.map((cite) => `// ${cite}`).join("\n") });
const reasonSpans = (cites: readonly string[]): CitingFile => ({ path: DELIBERATE_HOME, spans: commentSpans(reasonSource(cites)) });

/** The comments of every tracked script under the cite roots, and every line of the law documents. */
function citingSpans(tracked: Tracked): { readonly scripts: Source[]; readonly spans: CitingFile[] } {
  const scripts = [...tracked.paths]
    .filter((path) => CITE_ROOTS.some((root) => path.startsWith(root)) && SCRIPT_KINDS[extname(path)] !== undefined && !path.startsWith(VENDORED))
    .map((path) => ({ path, text: readFromRepo(path) }));
  const laws = [...tracked.paths].filter((path) => LAW_DOC.test(path)).map((path) => ({ path, text: readFromRepo(path) }));
  return {
    scripts,
    spans: [
      ...scripts.map((source) => ({ path: source.path, spans: commentSpans(source) })),
      ...laws.map(({ path, text }) => ({ path, spans: [{ line: 1, text }] })),
    ],
  };
}

// ── code line cites ─────────────────────────────────────────────────────────────────────────────────────────────────

// A work item, a plan folder's design and tasks, a decision record, a skill, an agent, a README: every tracked Markdown
// file is prose that sends an author to the code it names, so each is read whole, as a law document is. A report is a
// dated snapshot and is never read; a vendored tree is another project's.
const WORK_ITEM = /^docs\/work\/[^/]+\.md$/u;
const PLAN_DOC = /^docs\/plans\/[^/]+\/[^/]+\.md$/u;
const ADR_DOC = /^docs\/adr\/[^/]+\.md$/u;
const AGENT_DOC = /^\.claude\/(?:skills|agents)\/.+\.md$/u;
const REPORTS_DIR = "reports/";
const THIRD_PARTY_DIR = "vendor/";
// The Markdown homes the reader must have found, so a read that lost one would not pass its cites.
const PROSE_HOMES = [LAW_DOC, WORK_ITEM, PLAN_DOC, ADR_DOC, AGENT_DOC, /^tests\/.+\.md$/u, /^tooling\/.+\.md$/u, /^packages\/.+\.md$/u] as const;

const isProse = (path: string): boolean =>
  extname(path) === MARKDOWN && !(path.startsWith(VENDORED) || path.startsWith(REPORTS_DIR) || path.startsWith(THIRD_PARTY_DIR) || CODEMOD_FIXTURES.test(path));

/** A Markdown file's text with each code block blanked, its lines kept, so a sample cites nothing and lines still count. */
function withoutFences(text: string): string {
  const code = codeBlockLines(text);
  return text
    .split("\n")
    .map((line, at) => (code.has(at) ? "" : line))
    .join("\n");
}

/** Every prose file whole, and the comments of every script, sheet, config and hash-comment file the path reader reads. */
async function lineCitingFiles(tracked: Tracked, read: (path: string) => string = readFromRepo): Promise<CitingFile[]> {
  const files: CitingFile[] = [];
  for (const path of tracked.paths) {
    if (isProse(path)) {
      files.push({ path, spans: [{ line: 1, text: withoutFences(read(path)) }] });
    } else if (hasReadComments(path)) {
      const source = { path, text: read(path) };
      files.push({ path, spans: SCRIPT_KINDS[extname(path)] === undefined ? await commentsOf(source) : commentSpans(source) });
    }
  }
  return files;
}

// The path line cites of one line, then each bare line number whose nearest file named before it is a line-cited file:
// on the line, or for a number set apart in a parenthesis (`(:85)`, ``(`:571`)``), `before`, the last file an earlier
// line of the same paragraph named. Any other bare number on a later line is a port or an issue.
function lineCitesIn(line: string, before: string | undefined): string[] {
  const continued = [...line.matchAll(LINE_CONTINUATION)].flatMap(({ 0: token, index }) => {
    const carried = SET_APART.test(line.slice(0, index)) ? before : undefined;
    const owner = [...line.slice(0, index).matchAll(FILE_NAME)].at(-1)?.[0] ?? carried;
    return owner !== undefined && LINE_CITED_FILE.test(owner) ? [`${owner} ${token}`] : [];
  });
  const cited = [...line.matchAll(LINE_CITE), ...line.matchAll(LINE_WORDS)].map(([token]) => token);
  return [...cited, ...continued];
}

const SET_APART = /\(`?$/u;

// The lines of a span with the examples blanked, each with the last file the lines before it in the same paragraph named.
function spanLines(text: string): { readonly part: string; readonly before: string | undefined }[] {
  let before: string | undefined;
  return text.split("\n").map((raw) => {
    const part = raw.replaceAll(URL_RE, " ").replaceAll(QUOTED, " ");
    const line = { part, before };
    before = part.trim() === "" ? undefined : ([...part.matchAll(FILE_NAME)].at(-1)?.[0] ?? before);
    return line;
  });
}

// ── code symbol cites ───────────────────────────────────────────────────────────────────────────────────────────────

// What one file declares: each top-level binding with the member names its declarations spell (null where a
// declaration spells none), every member a top-level statement spells, a default export's included, and the names its
// export lists carry, and the modules it re-exports whole.
interface Declared {
  readonly bindings: ReadonlyMap<string, readonly (ReadonlySet<string> | null)[]>;
  readonly members: ReadonlySet<string>;
  readonly exported: ReadonlySet<string>;
  readonly reexported: readonly string[];
}

// The names a file's export lists carry: `export { name }`, `export { other as name }` and the same from a module.
const exportedNames = (source: SourceFile): readonly string[] =>
  source.statements.flatMap((statement) =>
    isExportDeclaration(statement) && statement.exportClause !== undefined && isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => element.name.text)
      : [],
  );

// The module specifiers a file re-exports whole with `export * from`, as written. A namespace re-export
// (`export * as trace from …`) binds one name and is no whole re-export.
const starExportSpecifiers = (source: SourceFile): readonly string[] =>
  source.statements.flatMap((statement) =>
    isExportDeclaration(statement) &&
    statement.exportClause === undefined &&
    statement.moduleSpecifier !== undefined &&
    isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );

/** Each file's declared names, every text parsed alone through the TypeScript 7 compiler in one batch. */
function declaredIn(texts: ReadonlyMap<string, string>): ReadonlyMap<string, Declared> {
  if (texts.size === 0) {
    return new Map();
  }
  return NativeWorld.readTexts(REPO_ROOT, texts, (source): Declared => {
    const bindings = new Map<string, (ReadonlySet<string> | null)[]>();
    for (const [name, declaration] of topLevelDeclarations(source)) {
      bindings.set(name, [...(bindings.get(name) ?? []), spelledMembers(declaration)]);
    }
    const members = new Set(source.statements.flatMap((statement) => [...(spelledMembers(statement) ?? [])]));
    return { bindings, members, exported: new Set(exportedNames(source)), reexported: starExportSpecifiers(source) };
  });
}

// A workspace package's specifier, which names a file under its source root.
const PACKAGE_SPECIFIER = /^@orb\/([\w-]+)\//u;

/** The tracked files a symbol cite's path may name: relative to its citer, rooted, a package specifier, beside its citer,
 *  or else every file whose path ends in a partial or bare name. */
function symbolFiles(citer: string, written: string, tracked: Tracked): string[] {
  const path = written.replace(PACKAGE_SPECIFIER, "packages/$1/src/");
  const beside = posix.normalize(posix.join(dirname(citer), path));
  if (path.startsWith(".")) {
    return tracked.paths.has(beside) ? [beside] : [];
  }
  if (tracked.paths.has(path) || tracked.paths.has(beside)) {
    return [tracked.paths.has(path) ? path : beside];
  }
  return [...tracked.paths].filter((file) => file.endsWith(`/${path}`));
}

// The tracked files a file's whole re-exports name: relative specifiers only, since a door re-exports its own module.
function reexportedFiles(file: string, declared: Declared | undefined, tracked: Tracked): string[] {
  return (declared?.reexported ?? []).flatMap((specifier) => {
    const target = posix.normalize(posix.join(dirname(file), specifier));
    return specifier.startsWith(".") && tracked.paths.has(target) ? [target] : [];
  });
}

/** Each named file's declared names, and those of every module it re-exports whole, through any chain of doors. */
function declaredThrough(files: ReadonlySet<string>, tracked: Tracked, read: (path: string) => string): ReadonlyMap<string, Declared> {
  const declared = new Map<string, Declared>();
  let wanted = files;
  while (wanted.size > 0) {
    const parsed = declaredIn(new Map([...wanted].map((file) => [file, read(file)] as const)));
    for (const [file, names] of parsed) {
      declared.set(file, names);
    }
    wanted = new Set([...parsed].flatMap(([file, names]) => reexportedFiles(file, names, tracked)).filter((file) => !declared.has(file)));
  }
  return declared;
}

// Whether a file declares the cite's name and spells every member it reads off it, or re-exports whole a module that
// does. A name only an export list carries, and a declaration whose members come from a type it refers to, have members
// the checker would have to read. A bare name may be a member a top-level declaration spells, such as a verb in the
// object a domain's factory returns.
function holds(file: string, cite: SymbolCite, declared: ReadonlyMap<string, Declared>, tracked: Tracked): boolean {
  const seen = new Set<string>();
  const visit = (at: string): boolean => {
    if (seen.has(at)) {
      return false;
    }
    seen.add(at);
    const names = declared.get(at);
    return holdsIn(names, cite) || reexportedFiles(at, names, tracked).some(visit);
  };
  return visit(file);
}

function holdsIn(declared: Declared | undefined, { home, members }: SymbolCite): boolean {
  const spelled = declared?.bindings.get(home);
  if (spelled === undefined) {
    return declared?.exported.has(home) === true || (members.length === 0 && declared?.members.has(home) === true);
  }
  return members.length === 0 || spelled.some((names) => names === null || members.every((member) => names.has(member)));
}

/** Each code symbol a comment, law document or work item pairs with a file that does not declare it, as
 *  `citer:line symbol in path`; the line is the comment's first, or 1 for a document read whole. */
function deadSymbolCites(files: readonly CitingFile[], tracked: Tracked, read: (path: string) => string = readFromRepo): string[] {
  const cites = files.flatMap(({ path, spans }) =>
    spans.flatMap(({ line, text }) =>
      symbolCitesIn(text).map((cite) => ({ where: `${path}:${String(line)}`, cite, files: symbolFiles(path, cite.path, tracked) })),
    ),
  );
  const declared = declaredThrough(new Set(cites.flatMap(({ files: named }) => named)), tracked, read);
  return cites
    .filter(({ cite, files: named }) => !named.some((file) => holds(file, cite, declared, tracked)))
    .map(({ where, cite }) => `${where} ${[cite.home, ...cite.members].join(".")} in ${cite.path}`);
}

/** Each code file a comment, law document or work item cites by line number, as `file:line token`. A URL and quoted
 *  text are examples, never cites. */
function codeLineCites(files: readonly CitingFile[]): string[] {
  return files.flatMap(({ path, spans }) =>
    spans.flatMap(({ line, text }) =>
      spanLines(text).flatMap(({ part, before }, offset) => lineCitesIn(part, before).map((token) => `${path}:${String(line + offset)} ${token}`)),
    ),
  );
}

const manifestScriptsSchema = z.looseObject({ scripts: z.record(z.string(), z.string()).optional() });

const scriptsOf = (manifest: string): string[] => Object.keys(manifestScriptsSchema.parse(JSON.parse(readFromRepo(manifest))).scripts ?? {});

async function universeOf(tracked: Tracked, scripts: readonly Source[]): Promise<Universe> {
  const eslint = eslintRuleIds(eslintConfig);
  // The composed config: the preset `extends` names (`no-circular`) are rules a comment may cite.
  const cruiserConfig = await extractDepcruiseConfig(join(REPO_ROOT, CRUISER_CONFIG));
  const cruiser = (cruiserConfig.forbidden ?? []).flatMap(({ name }) => (name === undefined ? [] : [name]));
  const stylelintRules = stylelintRuleIds();
  // A stylelint plugin rule shares the `orb/` namespace with the ESLint plugin, so one rule-id set holds both tools.
  const rules = new Set([...eslint.rules, ...stylelintRules]);
  const namespaces = new Set([...eslint.namespaces, ...stylelintRules.flatMap((rule) => (rule.includes("/") ? [rule.slice(0, rule.lastIndexOf("/"))] : []))]);
  const stems = [...tracked.paths].filter((path) => path.startsWith("tests/")).map((path) => basename(path).split(".")[0] ?? "");
  const anchors = new Map<string, Map<string, number>>();
  return {
    lawDocs: new Map([...tracked.paths].filter((path) => path.startsWith(LAW_DIR) && path.endsWith(MARKDOWN)).map((path) => [basename(path, MARKDOWN), path])),
    anchorsOf: (path) => anchors.get(path) ?? anchors.set(path, markdownAnchors(readFromRepo(path))).get(path) ?? new Map(),
    tracked,
    directories: directoriesOf(tracked.paths),
    minted: mintedDecisions(tracked),
    reserved: reservedWindow(readFromRepo(ADR_INDEX)),
    scripts: new Set(scriptsOf(ROOT_MANIFEST)),
    workspaceScripts: new Set([...tracked.paths].filter((path) => path === ROOT_MANIFEST || WORKSPACE_MANIFEST.test(path)).flatMap(scriptsOf)),
    lintNamespaces: namespaces,
    lintRules: rules,
    biome: biomeEnabled(readBiomeRage(), parseBiomeConfig(readFromRepo(BIOME_CONFIG))),
    checkerNames: new Set([...cruiser, ...stems, ...[...rules].map((rule) => rule.slice(rule.lastIndexOf("/") + 1))]),
    symbols: new Set([...declaredNames(scripts), ...libGlobals()]),
  };
}

describe("the real tree", () => {
  test("every decision, lint rule id and TSDoc link a code comment or law document names exists, and every enforcement claim names a checker that exists", {
    timeout: 300_000,
  }, async () => {
    const tracked = trackedFiles();
    const { scripts, spans } = citingSpans(tracked);
    const universe = await universeOf(tracked, scripts);
    // An unread source would pass every cite it holds: each owner yields a known member.
    expect(universe.reserved.to).toBeGreaterThan(universe.reserved.from);
    expect([universe.minted.has(317), universe.lintRules.has("orb/commented-code"), universe.biome.get("style")?.has("useNamingConvention")]).toStrictEqual([
      true,
      true,
      true,
    ]);
    expect([
      universe.symbols.has("createOrbPlugin"),
      universe.symbols.has("Promise"),
      universe.checkerNames.has("tooling-cli-via-index"),
      universe.checkerNames.has("no-circular"),
    ]).toStrictEqual([true, true, true, true]);
    // Claims are read where `orb/enforcement-claim-cites-checker` runs: TypeScript source.
    const typescript = spans.filter(({ path }) => TYPESCRIPT.test(path));
    // the ledger's deliberate entries cite decisions and law sections in data, which no comment reader sees
    expect(LEDGER_CITES.flatMap((cite) => citesIn(cite)).some(({ kind }) => kind === "decision")).toBe(true);
    expect({ dead: deadCites([...spans, reasonSpans(LEDGER_CITES)], universe), claims: unbackedClaims(typescript, universe) }).toStrictEqual({
      dead: [],
      claims: [],
    });
  });

  // Measured 14-18 s alone and 36-94 s beside a parallel scan, past the slow tag's budget.
  test("no prose file or code comment cites a file by line number", { tags: ["slow"], timeout: 300_000 }, async () => {
    const files = await lineCitingFiles(trackedFiles());
    // A read that missed a kind of citer would pass every line cite in it.
    expect(
      nonEmpty([...PROSE_HOMES, ...CITE_ROOTS.map((root) => new RegExp(`^${root}`, "u"))]).filter((kind) => !files.some(({ path }) => kind.test(path))),
    ).toStrictEqual([]);
    expect(nonEmpty([".ts", ".tsx", CSS_EXT, MARKDOWN, ".yaml", ".json"]).filter((ext) => !files.some(({ path }) => path.endsWith(ext)))).toStrictEqual([]);
    expect(codeLineCites(files)).toStrictEqual([]);
  });

  // Measured 15-28 s alone; one compiler process parses every cited file.
  test("every code symbol a prose file or code comment pairs with a file is declared there", { tags: ["slow"], timeout: 300_000 }, async () => {
    const tracked = trackedFiles();
    expect(deadSymbolCites(await lineCitingFiles(tracked), tracked)).toStrictEqual([]);
  });

  test("every path a code comment or law document names is a tracked file", async () => {
    const tracked = trackedFiles();
    const sources = candidateSources(tracked);
    // A read that missed a root or a language would pass every citation in it.
    expect(nonEmpty(SCANNED_ROOTS).filter((root) => !sources.some((source) => source.path.startsWith(`${root}/`)))).toStrictEqual([]);
    expect(sources.filter((source) => ROOT_CONFIG.test(source.path)).map((source) => extname(source.path))).toEqual(
      expect.arrayContaining([".ts", ".yaml", JSONC_EXT]),
    );
    expect(nonEmpty([".ts", ".tsx", CSS_EXT, MARKDOWN]).filter((ext) => !sources.some((source) => source.path.endsWith(ext)))).toStrictEqual([]);
    const evidence = evidenceSources(tracked);
    // A reader that missed the rows' cites would pass every one: both tiers are read, and they cite repo files.
    expect(
      nonEmpty(EVIDENCE_ROOTS).filter((root) => !evidence.some((source) => source.path.startsWith(root) && source.text.match(ROOTED) !== null)),
    ).toStrictEqual([]);
    expect(await staleCitations([...sources, ...evidence, reasonSource(LEDGER_CITES)], tracked)).toStrictEqual([]);
  });
});

describe("the reader", () => {
  const tracked: Tracked = {
    paths: new Set(["docs/law/Spine-Testing.md", "tests/a/real.ct.tsx", "packages/x/src/real.ts"]),
    basenames: new Set(["Spine-Testing.md", "real.ct.tsx", "real.ts"]),
  };

  test("refuses a missing path in every comment form a language has", async () => {
    const sources: Source[] = [
      { path: "packages/x/src/a.ts", text: "// see docs/law/Gone.md\nconst a = 1; /* tests/a/gone.ct.tsx */\n" },
      { path: "packages/x/src/b.ts", text: "/**\n * The header.\n *  pinned by app-shell.ct.tsx\n */\nexport const b = 1;\n" },
      { path: "packages/x/src/c.ts", text: "/* opened here\n   and continued in docs/law/Inner.md\n*/\nexport const c = 1;\n" },
      { path: "packages/x/src/d.tsx", text: "export const d = (\n  <div>\n    {/* the row\n        inner-gone.ct.tsx */}\n  </div>\n);\n" },
      { path: "packages/x/src/e.ts", text: 'const s = "it\'s"; // after-quote.ct.tsx\n' },
      { path: "packages/x/src/f.tsx", text: "export const f = (\n  <p>\n    Don't stop. {/* jsx-gone.ct.tsx */}\n  </p>\n);\n" },
      { path: "packages/x/src/g.css", text: ".a {\n  /* first line\n     ../gone.ts */\n  opacity: 1;\n}\n" },
      { path: "packages/x/src/h.ts", text: "// the band moved to gone-source.tsx\n" },
      { path: "tooling/run.sh", text: "echo hi\n# packages/x/src/gone.ts\n" },
      { path: "docs/law/Law.md", text: "# Law\n\nThe slot lives in `app-shell/lib/moved.ts` and `packages/x/src/gone.ts`.\n" },
    ];
    expect(await staleCitations(sources, tracked)).toStrictEqual([
      "packages/x/src/a.ts:1 docs/law/Gone.md",
      "packages/x/src/a.ts:2 tests/a/gone.ct.tsx",
      "packages/x/src/b.ts:3 app-shell.ct.tsx",
      "packages/x/src/c.ts:2 docs/law/Inner.md",
      "packages/x/src/d.tsx:4 inner-gone.ct.tsx",
      "packages/x/src/e.ts:1 after-quote.ct.tsx",
      "packages/x/src/f.tsx:3 jsx-gone.ct.tsx",
      "packages/x/src/g.css:3 ../gone.ts",
      "packages/x/src/h.ts:1 gone-source.tsx",
      "tooling/run.sh:2 packages/x/src/gone.ts",
      "docs/law/Law.md:3 packages/x/src/gone.ts",
      "docs/law/Law.md:3 app-shell/lib/moved.ts",
    ]);
  });

  test("reads the root configs, the workflow, image and hook homes and every tsconfig, and nothing else outside the scanned roots", async () => {
    const planted: Readonly<Record<string, string>> = {
      "eslint.config.ts": "// see tests/tooling/gone.test.ts\nexport default [];\n",
      "pnpm-workspace.yaml": "packages:\n  # pinned by tests/server/gone.int.test.ts\n  - packages/*\n",
      "tsconfig.base.json": '{\n  // docs/law/Gone.md owns this\n  "compilerOptions": { "path": "docs/law/Quoted.md" }\n}\n',
      "scripts/corpus-fixture.ts": "// moved to tooling/src/gone.ts\nexport {};\n",
      "scripts/install.sh": "# see docs/law/Gone.md\necho ok\n",
      ".github/workflows/ci.yml": "# docs/law/Gone.md\n",
      ".github/actions/setup/run.mjs": "// see tooling/src/gone.ts\nexport {};\n",
      "docker/compose.yaml": "# docs/law/Gone.md\n",
      "docker/entrypoint.sh": "# moved to scripts/gone.sh\n",
      [DOCKERFILE]: "# pinned by tests/tooling/gone.test.ts\nFROM node\n",
      ".claude/hooks/guard.mjs": "// see docs/law/Gone.md\n",
      "packages/x/tsconfig.json": '{\n  // the world docs/law/Gone.md names\n  "include": ["src"]\n}\n',
      "packages/x/package.json": '{ "description": "docs/law/Gone.md" }\n',
      "package.json": '{ "description": "docs/law/Gone.md" }\n',
    };
    const files: Tracked = { paths: new Set(Object.keys(planted)), basenames: new Set() };
    const sources = candidateSources(files, (path) => planted[path] ?? "");
    expect(await staleCitations(sources, tracked)).toStrictEqual([
      "eslint.config.ts:1 tests/tooling/gone.test.ts",
      "pnpm-workspace.yaml:2 tests/server/gone.int.test.ts",
      "tsconfig.base.json:2 docs/law/Gone.md",
      "scripts/corpus-fixture.ts:1 tooling/src/gone.ts",
      "scripts/install.sh:1 docs/law/Gone.md",
      ".github/workflows/ci.yml:1 docs/law/Gone.md",
      ".github/actions/setup/run.mjs:1 tooling/src/gone.ts",
      "docker/compose.yaml:1 docs/law/Gone.md",
      "docker/entrypoint.sh:1 scripts/gone.sh",
      "Dockerfile:1 tests/tooling/gone.test.ts",
      ".claude/hooks/guard.mjs:1 docs/law/Gone.md",
      "packages/x/tsconfig.json:2 docs/law/Gone.md",
    ]);
  });

  test("refuses a dead repo path a capability row's evidence cites, read through a constant too, and passes a tracked one and a vendor URL", async () => {
    const row = "packages/inference/src/capability/sources/curated/vendor.ts";
    const text = [
      'const PROBE_CITE = "docs/law/Gone-Probe.md, probe 7: the field is refused";',
      "export const rows = [",
      '  { evidence: { dated: "2026-12-01", cite: "docs/law/Spine-Testing.md: the probe ran" } },',
      '  { evidence: { dated: "2026-12-01", cite: "https://vendor.example/docs/law/Gone.md and https://vendor.example/api/tool_guide.md" } },',
      '  { evidence: { dated: "2026-12-01", cite: "packages/x/src/gone.ts reads the field; gone-sibling.ts writes it" } },',
      '  { evidence: { dated: "2026-12-01", cite: PROBE_CITE } },',
      '  { evidence: { dated: "2026-12-01", cite: "packages/x/src/real.ts, " + PROBE_CITE } },',
      "];",
    ].join("\n");
    const files: Tracked = { paths: new Set([row]), basenames: new Set() };
    expect(
      await staleCitations(
        evidenceSources(files, () => text),
        tracked,
      ),
    ).toStrictEqual([`${row}:5 packages/x/src/gone.ts`, `${row}:5 gone-sibling.ts`, `${row}:6 docs/law/Gone-Probe.md`, `${row}:7 docs/law/Gone-Probe.md`]);
  });

  test("refuses a capability row's cite spelled in a form the reader cannot resolve", () => {
    const row = "packages/inference/src/capability/sources/measured/vendor.ts";
    const files: Tracked = { paths: new Set([row]), basenames: new Set() };
    expect(() => evidenceSources(files, () => 'export const rows = [{ evidence: { cite: citeOf("docs/law/Gone.md") } }];')).toThrow(`${row}:1`);
  });

  test("passes a tracked path, a string, JSX text, a URL and a glob", async () => {
    const sources: Source[] = [
      { path: "packages/x/src/a.ts", text: "// docs/law/Spine-Testing.md and real.ct.tsx and ./real.ts\n" },
      { path: "packages/x/src/b.ts", text: 'const path = "docs/law/Gone.md"; const t = `/* tests/a/gone.ct.tsx */`;\n' },
      { path: "packages/x/src/c.tsx", text: "export const c = <p>See https://example.com and copy.ct.tsx // not a comment</p>;\n" },
      { path: "packages/x/src/d.ts", text: "// https://example.com/docs/law/Gone.md\n// every tests/**/*.ct.tsx and tests/a/ directory\n" },
      { path: "packages/x/src/f.ts", text: "// real.ts, its `-model.ts` sibling and react.d.ts\n" },
      { path: "packages/x/src/e.css", text: '.a { content: "/* gone.ct.tsx */"; }\n' },
      {
        path: "docs/law/Law.md",
        text: '# Law\n\nSee `packages/x/src/real.ts`, [the spine](./Spine-Testing.md), `<domain>/verbs/<action>.ts`, `legacy-source/ui/gone.ct.tsx` and `"./button": "./src/button/index.ts"`.\n',
      },
    ];
    expect(await staleCitations(sources, tracked)).toStrictEqual([]);
  });
});

describe("the line-cite reader", () => {
  test("refuses a line cite into any file the repo owns, in prose and in a comment of every language, and passes a quoted example, a fenced sample, a URL, a port and a vendor bundle", async () => {
    const planted: Readonly<Record<string, string>> = {
      "docs/law/Law.md": "# Law\n\nThe default lives at `packages/x/src/features.ts:855-862`.\n\n```text\nat run (stream.ts:55:3)\n```\n",
      ".claude/rules/rule.md": '# Rule\n\nSee same file :781 and `tool-round.ts:40`, never "quoted.ts:12".\n',
      "docs/work/3583-an-item.md":
        "# Item\n\nThe pin is in tasks.ts:15 (https://example.com/a.ts:9).\n\n`stream.ts` reads it again (`:120`), the server listens on localhost:5173, and `docker/README.md` says so at `:103`.\n",
      "packages/x/src/a.ts":
        '// The cap is read at ../b.tsx:12 and scripts/run.mjs:3.\n// A frame reads "at load (hub.ts:1:1)" in the log.\nexport const a = "c.ts:4";\n',
      "tests/x/a.test.ts": "/** Pinned by real.test.ts:9; Spine-Testing.md:40 is a doc. */\nexport {};\n",
      "packages/x/src/b.ts":
        "// The ring in ring.ts records the size,\n// which the entry exports (:85), while a server holds :3100 and the dev `:5173` pair.\nexport const b = 1;\n",
      "docs/work/3584-another.md":
        "# Item\n\nThe card in `results.tsx` line 113 reads it, as `README.md` says (`:7`).\n\nThe row in `view.ts` holds it.\n\nIt reads it again (`:120`).\n",
      "reports/lanes/a.md": "The cite at stream.ts:55 is a report's.\n",
      "docs/plans/p/design.md": "# P\n\nThe table sits in docs/law/Tier-3b-Providers.md:206-210 and [the spine](./Spine-Testing.md#L40).\n",
      "docs/adr/0001-a.md": "# D1\n\nThe cap is `packages/x/src/b.ts:7`.\n",
      "tests/support/README.md": "# Support\n\nSee `docker/README.md` lines 12-20.\n",
      "packages/x/src/s.css": ".a {\n  /* mirrors ../../y/shell.css:448 */\n  opacity: 1;\n}\n",
      "docker/run.yaml": "# the job at release.yml:107 and `docker/orbweaver.env:46`\nsteps: []\n",
      "packages/x/src/c.ts":
        "// The bundle reads it (`node_modules/ai/dist/index.js:13588`, `dist/index.d.ts:254`) and the permalink https://github.com/a/b/blob/0123abc/x.go#L9.\nexport {};\n",
      "vendor/lib/README.md": "Another project's README.md:9 stays.\n",
    };
    const files = await lineCitingFiles({ paths: new Set(Object.keys(planted)), basenames: new Set() }, (path) => planted[path] ?? "");
    expect(codeLineCites(files)).toStrictEqual([
      "docs/law/Law.md:3 packages/x/src/features.ts:855",
      ".claude/rules/rule.md:3 tool-round.ts:40",
      "docs/work/3583-an-item.md:3 tasks.ts:15",
      "docs/work/3583-an-item.md:5 stream.ts :120",
      "docs/work/3583-an-item.md:5 README.md :103",
      "packages/x/src/a.ts:1 ../b.tsx:12",
      "packages/x/src/a.ts:1 scripts/run.mjs:3",
      "tests/x/a.test.ts:1 real.test.ts:9",
      "tests/x/a.test.ts:1 Spine-Testing.md:40",
      "packages/x/src/b.ts:2 ring.ts :85",
      "docs/work/3584-another.md:3 results.tsx` line 113",
      "docs/work/3584-another.md:3 README.md :7",
      "docs/plans/p/design.md:3 docs/law/Tier-3b-Providers.md:206",
      "docs/plans/p/design.md:3 ./Spine-Testing.md#L40",
      "docs/adr/0001-a.md:3 packages/x/src/b.ts:7",
      "tests/support/README.md:3 docker/README.md` lines 12",
      "packages/x/src/s.css:2 ../../y/shell.css:448",
      "docker/run.yaml:1 release.yml:107",
      "docker/run.yaml:1 docker/orbweaver.env:46",
    ]);
  });
});

describe("the symbol-cite reader", () => {
  test("refuses a renamed symbol, a gone member and a file that names nothing, and passes a declared name, a member, an export, a door's whole re-export, a factory's verb and a prose word", async () => {
    const planted: Readonly<Record<string, string>> = {
      "packages/x/src/ring.ts":
        'export class RequestRing {\n  #recordSizes(): void {}\n}\nexport const mintTurnId = (): string => "t";\nexport { mintTurnId as mintId };\nexport function verbs(): object {\n  const local = 1;\n  return { readRing: (): number => local };\n}\n',
      "packages/x/src/use.ts":
        "// `RequestRing.#recordSizes` in `packages/x/src/ring.ts` records it, `mintId` in ./ring.ts names it, `readRing` in\n// `ring.ts` serves it and the values in ring.ts stay English; after a rename `mintTurnKey` in `ring.ts`,\n// `RequestRing.#recordBody` in `src/ring.ts` and the local `local` in `ring.ts` are gone.\nexport {};\n",
      "packages/x/src/index.ts": 'export * from "./ring.ts";\n',
      "docs/law/Law.md":
        "# Law\n\nThe id comes from `mintTurnId` in `packages/x/src/ring.ts`, read through its door as `mintTurnId` in `packages/x/src/index.ts`, never from `mintTurnId` in `packages/x/src/gone.ts` or `mintTurnKey` in `packages/x/src/index.ts`.\n",
    };
    const tracked: Tracked = { paths: new Set(Object.keys(planted)), basenames: new Set() };
    const files = await lineCitingFiles(tracked, (path) => planted[path] ?? "");
    expect(deadSymbolCites(files, tracked, (path) => planted[path] ?? "")).toStrictEqual([
      "packages/x/src/use.ts:1 mintTurnKey in ring.ts",
      "packages/x/src/use.ts:1 RequestRing.#recordBody in src/ring.ts",
      "packages/x/src/use.ts:1 local in ring.ts",
      "docs/law/Law.md:1 mintTurnId in packages/x/src/gone.ts",
      "docs/law/Law.md:1 mintTurnKey in packages/x/src/index.ts",
    ]);
  });
});

describe("the cite resolver", () => {
  const lawPath = "docs/law/Law-Of-Things.md";
  // A second law doc whose name opens with the same `Law-` stem, so `Law` alone names neither.
  const siblingPath = "docs/law/Law-Book.md";
  // Numbered, lettered and aliased headings, numbered lists under headings 7 and 10, and a fenced `#` line that is no
  // heading. §7.5 has two homes: item 5 under heading 7 and the alias on a heading. The title names §3 and §10 as
  // cross-references, which add no home.
  const plantedLaw =
    "# Law (Laws 2-4: §3-§10)\n\n## 3. Three\n\n## Dispatch (spine §7.6)\n\n## Unions (spine §7.5)\n\n## 7. Seven\n\n5. five\n\n## 10. Rules\n\n1. one\n2. two\n\n### 6a. Lettered\n\n```sh\n# 9. not a heading\n```\n";
  const universe: Universe = {
    tracked: {
      paths: new Set(["tests/tooling/real.test.ts", "packages/x/src/real.ts", lawPath, siblingPath]),
      basenames: new Set(["real.test.ts", "real.ts", basename(lawPath), basename(siblingPath)]),
    },
    directories: directoriesOf(["tests/tooling/real.test.ts", "packages/x/src/real.ts"]),
    minted: new Set([141, 317]),
    reserved: reservedWindow("A planted index: D10–D20 are reserved for a planted reason."),
    scripts: new Set(["test", "lint:eslint", "knip"]),
    workspaceScripts: new Set(["test", "lint:eslint", "knip", "surface:build"]),
    lintNamespaces: new Set(["orb", "@typescript-eslint"]),
    lintRules: new Set(["orb/commented-code", "@typescript-eslint/no-deprecated", "no-restricted-syntax"]),
    biome: new Map([["style", new Set(["useNamingConvention"])]]),
    checkerNames: new Set(["tooling-cli-via-index", "real", "commented-code"]),
    symbols: new Set(["createRoot", "Root", "dispose"]),
    lawDocs: new Map([
      [basename(lawPath, MARKDOWN), lawPath],
      [basename(siblingPath, MARKDOWN), siblingPath],
    ]),
    anchorsOf: (path) => (path === lawPath ? markdownAnchors(plantedLaw) : new Map()),
  };
  const comments = (path: string, text: string): CitingFile => ({
    path,
    spans: commentSpans({ path, text }),
  });

  test("refuses a deliberate reason whose decision, section or path names nothing, and passes one whose cites resolve", async () => {
    const entries = [
      "D9: a ruling nobody minted",
      `${basename(lawPath, MARKDOWN)} §4: a section the law lacks`,
      "packages/x/src/gone.ts writes it",
      "D141 and packages/x/src/real.ts hold it",
    ];
    expect({ dead: deadCites([reasonSpans(entries)], universe), stale: await staleCitations([reasonSource(entries)], universe.tracked) }).toStrictEqual({
      dead: [`${DELIBERATE_HOME}:1 D9`, `${DELIBERATE_HOME}:2 ${basename(lawPath, MARKDOWN)}§4`],
      stale: [`${DELIBERATE_HOME}:3 packages/x/src/gone.ts`],
    });
  });

  test("reads the reserved window from the index sentence, and a rephrased sentence reads no window", () => {
    expect(universe.reserved).toStrictEqual({ from: 10, to: 20 });
    expect(Number.isNaN(reservedWindow("D10 to D20 are kept back.").from)).toBe(true);
  });

  test("refuses a decision no ADR file or reserved number carries, and passes a minted one, a reserved one and a range announcement", () => {
    const file = comments("packages/x/src/a.ts", "// D141 and D317 hold; D15 is reserved; D165+ is next\n// D346 and D9 name nothing\nexport {};\n");
    expect(deadCites([file], universe)).toStrictEqual(["packages/x/src/a.ts:2 D346", "packages/x/src/a.ts:2 D9"]);
  });

  test("refuses a rule id in a loaded namespace that names no rule, and a Biome rule outside its group", () => {
    const file = comments(
      "packages/x/src/a.ts",
      "// `orb/commented-code`, `@typescript-eslint/no-deprecated` and `lint/style/useNamingConvention` hold\n// `orb/ghost-rule`, `@typescript-eslint/ghost-rule`, `lint/style/noGhost` and `lint/ghost` do not; `domain/chat` is a directory\n// orb/commented-code holds bare; orb/bare-ghost does not, and @orb/ui/button is a package door\n// the tests/tooling/ directory holds and tests/gone/ does not\nexport {};\n",
    );
    expect(deadCites([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:2 orb/ghost-rule",
      "packages/x/src/a.ts:2 @typescript-eslint/ghost-rule",
      "packages/x/src/a.ts:2 lint/style/noGhost",
      "packages/x/src/a.ts:2 lint/ghost",
      "packages/x/src/a.ts:3 orb/bare-ghost",
      "packages/x/src/a.ts:4 tests/gone/",
    ]);
  });

  test("refuses a TSDoc link to a name nothing declares, and passes a declared symbol, a dotted member, a package-qualified symbol and a URL", () => {
    const file = comments(
      "packages/x/src/a.ts",
      "/**\n * See {@link createRoot}, {@link Root.dispose}, {@link @orb/x#Root} and {@link https://example.com}.\n * Not {@link goneHelper} or {@link Root.gone}.\n */\nexport const a = 1;\n",
    );
    expect(deadCites([file], universe)).toStrictEqual(["packages/x/src/a.ts:3 goneHelper", "packages/x/src/a.ts:3 Root.gone"]);
  });

  test("refuses a section its doc does not carry, in every doc spelling, and passes a heading, an alias, a numbered item and a stem that names no doc", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// `docs/law/Law-Of-Things.md` §3, Law-Of-Things §7.6, Law-Of §10.2 and [the law](../../../docs/law/Law-Of-Things.md) §6a hold.",
        "// Law-Of-Things.md §3–§4, Law-Of-Things §9 and Law-Of-Things §10.3 do not; the snap skill §5 and the guide §3 name no doc.",
        "export {};",
      ].join("\n"),
    );
    expect(deadCites([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:2 Law-Of-Things.md§4",
      "packages/x/src/a.ts:2 Law-Of-Things§9",
      "packages/x/src/a.ts:2 Law-Of-Things§10.3",
    ]);
  });

  test("reads the possessive, parenthesized and comma spellings and an en-dash range end, and refuses an ambiguous stem", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// Law-Of-Things's §3, Law-Of-Things (§7.6), Law-Of-Things.md, §6a and Law-Of-Things §10.1–10.2 hold.",
        "// Law-Of-Things’s §4, Law-Of-Things (§9), Law-Of-Things.md, §5, Law-Of-Things §10.1–10.3 and Law §3 do not.",
        "export {};",
      ].join("\n"),
    );
    expect(deadCites([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:2 Law-Of-Things§4",
      "packages/x/src/a.ts:2 Law-Of-Things§9",
      "packages/x/src/a.ts:2 Law-Of-Things.md§5",
      "packages/x/src/a.ts:2 Law-Of-Things§10.3",
      "packages/x/src/a.ts:2 Law§3",
    ]);
  });

  test("reads the plural sign, the number before its doc and a spaced parenthesis, and refuses a number two headings carry", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// Law-Of-Things §§3–10, §6a of Law-Of-Things, Law-Of-Things ( §10.1 ) and §§10.1, 10.2 of the Law-Of-Things.md hold.",
        "// Law-Of-Things §§3-4, §9 of Law-Of-Things, Law-Of-Things ( §5 ) and Law-Of-Things §7.5 do not.",
        "export {};",
      ].join("\n"),
    );
    expect(deadCites([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:2 Law-Of-Things§4",
      "packages/x/src/a.ts:2 Law-Of-Things§5",
      "packages/x/src/a.ts:2 Law-Of-Things§7.5",
      "packages/x/src/a.ts:2 Law-Of-Things§9",
    ]);
  });

  test("reads a law document's decisions and rule ids", () => {
    const law: CitingFile = {
      path: "docs/law/Law.md",
      spans: [{ line: 1, text: "# Law\n\nSee D141 and `orb/commented-code`.\n\nSee D400 and `orb/gone`.\n" }],
    };
    expect(deadCites([law], universe)).toStrictEqual(["docs/law/Law.md:5 D400", "docs/law/Law.md:5 orb/gone"]);
  });

  test("refuses an enforcement claim that names no checker or a dead one, and passes one whose cite resolves", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// A CT pins the header to the column.",
        "// The order is pinned by tests/tooling/gone.test.ts.",
        "// dependency-cruiser bans the edge (`ghost-edge`).",
        "// The order is pinned by tests/tooling/real.test.ts.",
        "// `orb/commented-code` is the lint that refuses parked code; biome forbids it via `lint/style/useNamingConvention`.",
        "// dependency-cruiser bans the edge (policy `tooling-cli-via-index`).",
        "// A test must pin this. If the test fails, read the log. It cannot be pinned by a rendered test.",
        '// The message quotes "a CT pins the header" as an example.',
        "// A wrapped claim is pinned by",
        "// tests/tooling/real.test.ts on its next line.",
        "export {};",
      ].join("\n"),
    );
    expect(unbackedClaims([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:1 A CT pins the header to the column.",
      "packages/x/src/a.ts:2 The order is pinned by tests/tooling/gone.test.ts.",
      "packages/x/src/a.ts:3 dependency-cruiser bans the edge (`ghost-edge`).",
    ]);
  });

  test("reads a claim with a bare subject, a plural subject, a fourth verb form, a will-future and a tool's own name", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// Lint refuses the import.",
        "// Tests pin the order.",
        "// Our tests cover the reset.",
        "// dependency-cruiser bars the edge.",
        "// A CT will catch the drift.",
        "// tsc refuses a missing case.",
        "// The typecheck fails on a missing case.",
        "// check:boot-chunk separately enforces the ceiling.",
        "// `check:db-baseline` fails until the chain records it.",
        "// surface:build holds the slot list (`pnpm knip`).",
        "export {};",
      ].join("\n"),
    );
    expect(unbackedClaims([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:1 Lint refuses the import.",
      "packages/x/src/a.ts:2 Tests pin the order.",
      "packages/x/src/a.ts:3 Our tests cover the reset.",
      "packages/x/src/a.ts:4 dependency-cruiser bars the edge.",
      "packages/x/src/a.ts:5 A CT will catch the drift.",
      "packages/x/src/a.ts:6 tsc refuses a missing case.",
      "packages/x/src/a.ts:7 The typecheck fails on a missing case.",
      "packages/x/src/a.ts:8 check:boot-chunk separately enforces the ceiling.",
      "packages/x/src/a.ts:9 `check:db-baseline` fails until the chain records it.",
    ]);
  });

  test("passes a compound noun, an object a checker reads, a hyphenated adjective, reported speech, a denial, a relative clause and a heading", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// The slot names the stage for the styles tier and the CT pin.",
        "// The fixture is the item the content seeder suites assert on.",
        "// These are the values a test asserts or sends.",
        "// The arm is probe-verified in the CT chromium build.",
        "// A comment sentence that claims a test holds a fact names it.",
        "// No lint rule refuses a second one.",
        "// Suites that prove a boot step take the grant here.",
        "// Native ESLint guards for how tests are authored.",
        "export {};",
      ].join("\n"),
    );
    expect(unbackedClaims([file], universe)).toStrictEqual([]);
  });

  test("a whole-suite command, a source file that is no checker and a dead script name back no claim", () => {
    const file = comments(
      "packages/x/src/a.ts",
      [
        "// A test pins the order (`pnpm test`).",
        "// A test pins the order, see packages/x/src/real.ts.",
        "// A test pins the order (`check:gone`).",
        "// A test pins the order (`pnpm knip`).",
        "// A test pins the order (tests/tooling/real.test.ts).",
        "export {};",
      ].join("\n"),
    );
    expect(unbackedClaims([file], universe)).toStrictEqual([
      "packages/x/src/a.ts:1 A test pins the order (`pnpm test`).",
      "packages/x/src/a.ts:2 A test pins the order, see packages/x/src/real.ts.",
      "packages/x/src/a.ts:3 A test pins the order (`check:gone`).",
    ]);
  });

  test("a rule a plugin registers or a preset lists but no block turns on is no rule a cite may name", () => {
    const eslint = eslintRuleIds([
      { plugins: { p: {} }, rules: { "p/on": "error", "p/off": "off", "p/tuple-off": ["off", {}], "p/tuple-on": [1], "core-off": 0 } },
    ]);
    expect([...eslint.rules]).toStrictEqual(["p/on", "p/tuple-on"]);
    const rage = "Linter:\n  Enabled rules:\n    style/useNamingConvention\n\nWorkspace:\n";
    const biome = biomeEnabled(rage, {
      overrides: [{ linter: { rules: { suspicious: { noOn: "error", noOff: "off", noLevelOff: { level: "off" } }, style: { recommended: true } } } }],
    });
    expect([...biome].map(([group, rules]) => [group, [...rules]])).toStrictEqual([
      ["style", ["useNamingConvention"]],
      ["suspicious", ["noOn"]],
    ]);
  });

  test("a claim in a test or a rule source about the test it sits in names itself", () => {
    const text = "// The test fails on its own timeout. A CT pins the header.\nexport {};\n";
    expect(unbackedClaims([comments("tests/x/a.test.ts", text)], universe)).toStrictEqual(["tests/x/a.test.ts:1 A CT pins the header."]);
    expect(unbackedClaims([comments("packages/x/src/a.ts", text)], universe)).toStrictEqual([
      "packages/x/src/a.ts:1 The test fails on its own timeout.",
      "packages/x/src/a.ts:1 A CT pins the header.",
    ]);
  });
});
