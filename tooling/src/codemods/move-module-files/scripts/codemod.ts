// Repoints module specifiers and path cites for a set of file moves: every importer of a moved file, every specifier
// inside a moved file, and every comment that cites a moved file or sits in one is rewritten for the post-move tree.
// Run it before the `git mv`, while each path still names its file.
//
// A specifier is a static, re-export or dynamic import, or the module name a Vitest mock call takes. An alias
// specifier resolves through the `imports` map of the nearest `package.json`, as Node resolves it, so the package's own
// `#src/` and `#<module>` aliases and the root `#<package>/` aliases all follow a move. A comment's cites follow the
// move as `./cites.ts` reads them, and so does a string literal that holds a moved file's rooted path.

import type { Codemod, Edit, GetSelector, Rule, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files } from "codemod/files";
import { join } from "path";
import { parsePlan, planEntries, planField, planObject, planString, readPlan } from "../../lib/plan.ts";
import { planImports } from "../../lib/specifier.ts";
import { dirOf, recite, relativeSpecifier, resolvePath, respellPath } from "./cites.ts";

// The plan lives in the target directory so a directory fixture can carry its own.
const DEFAULT_PLAN_FILE = "codemod-module-moves.json";
// `#src/<path>` names a file inside the importer's own package source (Core-0 §1, principle 2).
const SRC_ALIAS = "#src/";
const PACKAGE_SRC = /^(packages\/[^/]+\/src)\//u;
const PACKAGE_MANIFEST = "package.json";
// The Vitest calls whose first argument names a module.
const MOCK_CALLS = "^(?:mock|doMock|unmock|doUnmock|importActual|importMock)$";

// A string that names a module: a static, re-export or dynamic import, or a Vitest mock call's module.
const SPECIFIER_STRING: Rule<TS> = {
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
              { has: { field: "property", kind: "property_identifier", regex: MOCK_CALLS } },
            ],
          },
        },
      },
    },
  ],
};

const MODULE_SPECIFIER: RuleConfig<TS> = { rule: { any: [SPECIFIER_STRING, { kind: "string" }, { kind: "comment" }] } };
const SPECIFIER: RuleConfig<TS> = { rule: SPECIFIER_STRING };

/** Every string and every comment; the plan decides which ones change. */
export const getSelector: GetSelector<TS> = () => MODULE_SPECIFIER;

/** The planned moves, old path to new, from the plan file at `path`. */
export const readMoves = (path: string): ReadonlyMap<string, string> =>
  readPlan(path, (value, at) => planField(planObject(value, at), at, "moves", planEntries(planString)));

// A file's module spelling relative to `moved`. Inside one package's source a relative import climbs at most one
// directory (`package-parent-climb`); a deeper target is spelled through the package's own alias instead.
function spellRelative(moved: string, next: string): string {
  const spelled = relativeSpecifier(dirOf(moved), next);
  const movedSrc = PACKAGE_SRC.exec(moved)?.[1];
  const deepInSrc = spelled.startsWith("../../") && movedSrc !== undefined && next.startsWith(`${movedSrc}/`);
  return deepInSrc ? `${SRC_ALIAS}${next.slice(movedSrc.length + 1)}` : spelled;
}

/** One `imports` entry: the alias pattern and the target-relative path pattern it maps to, each split at its `*`. */
interface AliasEntry {
  readonly key: string;
  readonly keyHead: string;
  readonly keyTail: string | null;
  readonly pathHead: string;
  readonly pathTail: string;
}

/** The `imports` map of the nearest `package.json` above a path. */
interface Scope {
  readonly dir: string;
  readonly entries: readonly AliasEntry[];
}

// A conditions object maps no single path, so only a string target is an alias entry.
function entriesOf(dir: string, imports: ReadonlyMap<string, unknown>): readonly AliasEntry[] {
  const entries = [...imports].flatMap(([key, value]): AliasEntry[] => {
    if (typeof value !== "string") {
      return [];
    }
    const path = resolvePath(dir, value);
    const [keyHead = key, keyTail = null] = key.split("*");
    const [pathHead = path, pathTail = ""] = path.split("*");
    return [{ key, keyHead, keyTail, pathHead, pathTail }];
  });
  // Node takes the pattern with the longest text before its `*`, so `#src/x` resolves through `#src/*`, never `#*`.
  return entries.toSorted((left, right) => right.keyHead.length - left.keyHead.length);
}

// The target root and each directory below it on the way to `dir` that exists: a moved file's new directory may not
// exist yet, and it then takes its nearest existing ancestor's scope.
function existingAncestors(dir: string): readonly string[] {
  const parts = dir.split("/").filter((part) => part !== "");
  const found = [""];
  for (const index of parts.keys()) {
    const ancestor = parts.slice(0, index + 1).join("/");
    if (!files.exists(ancestor)) {
      break;
    }
    found.push(ancestor);
  }
  return found;
}

function scopeOf(path: string, scopes: Map<string, Scope | null>): Scope | null {
  const cached = scopes.get(dirOf(path));
  if (cached !== undefined) {
    return cached;
  }
  let scope: Scope | null = null;
  for (const dir of existingAncestors(dirOf(path))) {
    const manifest = dir === "" ? PACKAGE_MANIFEST : join(dir, PACKAGE_MANIFEST);
    if (files.exists(manifest)) {
      scope = { dir, entries: entriesOf(dir, readPlan(manifest, planImports)) };
    }
  }
  scopes.set(dirOf(path), scope);
  return scope;
}

// The text a `*` stands for when `text` fits the pattern `head*tail`; Node requires it to be non-empty.
function starOf(text: string, head: string, tail: string): string | null {
  const fits = text.length > head.length + tail.length && text.startsWith(head) && text.endsWith(tail);
  return fits ? text.slice(head.length, text.length - tail.length) : null;
}

function resolveAlias(scope: Scope, specifier: string): { readonly entry: AliasEntry; readonly path: string } | null {
  for (const entry of scope.entries) {
    if (entry.keyTail === null) {
      if (specifier === entry.key) {
        return { entry, path: entry.pathHead };
      }
      continue;
    }
    const star = starOf(specifier, entry.keyHead, entry.keyTail);
    if (star !== null) {
      return { entry, path: `${entry.pathHead}${star}${entry.pathTail}` };
    }
  }
  return null;
}

function spellThrough(entry: AliasEntry, path: string): string | null {
  if (entry.keyTail === null) {
    return path === entry.pathHead ? entry.key : null;
  }
  const star = starOf(path, entry.pathHead, entry.pathTail);
  return star === null ? null : `${entry.keyHead}${star}${entry.keyTail}`;
}

// The alias spelling of `path` in `scope`, the importer's own pattern first, accepted only when it resolves back to
// `path` so a longer pattern cannot capture it.
function aliasFor(scope: Scope, path: string, preferred: AliasEntry): string | null {
  for (const entry of [preferred, ...scope.entries.filter((other) => other !== preferred)]) {
    const spelled = spellThrough(entry, path);
    if (spelled !== null && resolveAlias(scope, spelled)?.path === path) {
      return spelled;
    }
  }
  return null;
}

interface MoveContext {
  readonly plan: ReadonlyMap<string, string>;
  readonly importer: string;
  readonly moved: string;
  readonly scopes: Map<string, Scope | null>;
  readonly partials: ReadonlyMap<string, string>;
}

// An alias specifier keeps its alias while the scope the moved importer lands in can spell the target; otherwise it
// becomes relative. A bare package name resolves through no alias and stays.
function respellAlias(specifier: string, context: MoveContext): string | null {
  const scope = scopeOf(context.importer, context.scopes);
  if (scope === null) {
    return null;
  }
  const resolved = resolveAlias(scope, specifier);
  if (resolved === null) {
    return null;
  }
  const next = context.plan.get(resolved.path) ?? resolved.path;
  const movedScope = scopeOf(context.moved, context.scopes);
  if (movedScope === null) {
    return spellRelative(context.moved, next);
  }
  if (next === resolved.path && movedScope.dir === scope.dir) {
    return null;
  }
  return aliasFor(movedScope, next, resolved.entry) ?? spellRelative(context.moved, next);
}

// The new spelling of one specifier, or null when neither the importer nor the file it names moves.
function respell(specifier: string, context: MoveContext): string | null {
  const { plan, importer, moved } = context;
  if (!specifier.startsWith(".")) {
    const final = respellAlias(specifier, context);
    return final === specifier ? null : final;
  }
  const target = resolvePath(dirOf(importer), specifier);
  const next = plan.get(target) ?? target;
  if (next === target && moved === importer) {
    return null;
  }
  const final = spellRelative(moved, next);
  return final === specifier ? null : final;
}

function editOf(node: SgNode<TS>, context: MoveContext): Edit | null {
  const text = node.text();
  if (node.kind() === "comment") {
    const next = recite(text, { plan: context.plan, file: context.importer, moved: context.moved, partials: context.partials });
    return next === text ? null : node.replace(next);
  }
  const quote = text[0] ?? '"';
  const content = text.slice(1, -1);
  const next = node.matches(SPECIFIER) ? respell(content, context) : respellPath(content, context.plan);
  return next === null || next === content ? null : node.replace(`${quote}${next}${quote}`);
}

const codemod: Codemod<TS> = (root, options) => {
  const plan = readMoves(options.params["plan"] ?? DEFAULT_PLAN_FILE);
  const importer = root.relativeFilename();
  const partials = parsePlan(options.params["partials"] ?? "{}", planEntries(planString));
  const context: MoveContext = { plan, importer, moved: plan.get(importer) ?? importer, scopes: new Map(), partials };
  const rootNode = root.root();
  const nodes = options.matches ?? rootNode.findAll(MODULE_SPECIFIER);
  const edits = nodes.flatMap((node) => editOf(node, context) ?? []);
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
