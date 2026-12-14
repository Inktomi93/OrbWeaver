// The delete trial: each candidate of the named buckets is removed in a throwaway snapshot, with every export
// specifier and re-export that names it, and every error the removal adds to the files that can break is a reader the
// graph missed, named by file and line.
//
// - A member deletes with its coupled copies: its zod twin keys (a schema key whose `satisfies` check pairs it with that
//   one member), its own wire copy, and each flow slot its value fills that is a member finding too, a port copy no one
//   reads. Each copy brings its own twin keys too. A removal that leaves a copy judges the copy's type, not a reader. A
//   slot someone reads is no finding, so the error at the fill stays a read.
// - The files that can break are the edited files and every file the import graph says an edit of them reaches
//   (Trials #checkedFor). Only a file that sees an edited file's declarations can gain an error, and it sees them only
//   through an import chain, an augmentation, a global or a script file: the graph's reach covers each. A file that
//   names the member, its holder or a computed member's key without such a chain cannot see the delete.
// - The import graph, the global and augmentation reach and the same-error key are the shared ones in
//   tooling/src/floor/typescript/import-graph.ts.
// - An error inside an import or export declaration only names the candidate, so a delete removes or rewrites that
//   site with it: a binding. An excess-property error is the object literal that writes the member, and any other error
//   inside that literal member (a method parameter that lost its contextual type) is part of the same write. An error
//   at a target the graph's roles judge stored into and not read (`=`, a discarded `+=` or bump, ../engine/roles.ts) is a
//   write too, and so is an error at an object literal's property name, at the name a declaration binds one to, or at a
//   literal that spells the member's key, such as a literal whose union arm lost its discriminant. A write into the
//   literal an annotated declaration binds undoes the narrowing its union type took from that literal, so an error at a
//   later use of the binding that spells nothing of the member is that write's `cascade`, never a read. An error at a
//   string in a type (a `Pick` argument, an indexed access) is a key use, as the graph's roles judge it; a string value,
//   or a call's type argument, can reach a read and stays one. Bindings, key uses, cascades and writes alone leave a
//   candidate named-only. An import binding its own file uses is a read, placed at the use: a failed import types its
//   uses without an error.
// - A delete that leaves the member's holder and each of its coupled copies with no member leaves a shape its own copy's
//   slot cannot take (zod types an empty object's output `Record<string, never>`, which no interface fits), so an error
//   that spells no name of the member is the emptied holder's: `emptied`, no read. Without a coupled copy the slot that
//   requires the member is another's, and the error stays a read.
// - A read a Drizzle write copies into a column is the column's, as the graph's store rule has it (sites.ts
//   handedToColumn): it is no reference that refutes, and an error there is a write.
// - An unused-code diagnostic (reportsUnnecessary) the delete adds is a declaration only the candidate read, not a
//   reader of the candidate, so it refutes nothing and is dropped.
// - Reads only outside the product (a test, a type test, tooling) make the verdict refuted-test-only: a test read
//   annotates a candidate and never keeps it.
// - Before any snapshot, find-references on each candidate (./verify.ts referencesOf): a product read the checker
//   resolves to the candidate refutes it with no compile (refuted-references). The same pass gives the export sites a
//   delete removes and the occurrence spans that attribute a group's errors, ahead of the base-symbol owner.
// - tsc's own unused verdict, a reportsUnnecessary diagnostic at the candidate's name in the base program, is recorded
//   beside each trial and never decides it.
// - A compile-clean candidate is compile-clean-literal when a hit of its name outside its own sites, in product source, snap
//   or loaded product data, names its own declaration, through the fields literal stage's own judge (../engine/literal-hits.ts):
//   the checker resolves it there, or it is a read or a data key off a value whose type carries the member. A hit in a
//   test, the rest of the tooling or a config only annotates, and a code hit the checker resolves to another declaration
//   of the name is no hit. A name is searched by the text it is read by (a computed member by its key's value, a quoted
//   key by its text); a private name is never searched, and a name that spans lines keeps compile-clean with a note.
// - Snap drives the real app as its user does (D357, ../engine/state.ts productReader), so a compile error and a literal hit
//   under snap both count as a product read, in the trial and in the control.
// - A delete cannot see a read that reaches the member through another type's declaration of its name (BLIND_SHAPES). A
//   member candidate that compiles clean or stays named-only is `blind`, with each such declaration listed, when a
//   product read resolves to another declaration of the name and that declaration's type relates to the holder by
//   assignability: the holder's values flow into it with the name optional there (optional-slot, as a spread or a
//   plain argument), or its values flow into the holder (redeclared-member). Both leave the deleted holder accepted
//   where the read lives. Whether a value really flows is not known, so the verdict says the trial cannot decide, not
//   that the member is read; a related type that only spells the same names is flagged too, an unrelated one is not.
// - The control, a whole-product pass run only when asked: TypeScript's reportsUnnecessary diagnostics, from the
//   suggestion and the semantic lists (noUnusedLocals reports them as errors), against the graph's dead non-exported
//   units and dead private class members. The graph judges no local, parameter or import, so TypeScript's findings on
//   those list as graph-unjudged.

import { relative } from "node:path";
import type { Declaration, Node, SourceFile, VariableDeclaration } from "@typescript/native/ast";
import {
  getCombinedModifierFlags,
  isArrayLiteralExpression,
  isArrayTypeNode,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isEnumDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isMethodDeclaration,
  isNamedExports,
  isNamespaceImport,
  isNewExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPrivateIdentifier,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTupleTypeNode,
  isTypeLiteralNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  ModifierFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Diagnostic, NodeHandle, ProjectId } from "@typescript/native/sync";
import { editorLineOf, readEditorText } from "../../floor/typescript/editor-lines.ts";
import type { AddedError, Splice } from "../../floor/typescript/import-graph.ts";
import { addedErrors, ImportGraph, spliced } from "../../floor/typescript/import-graph.ts";
import type { Analysis, Bucket, Finding } from "../engine/analyse.ts";
import { analyse, BUCKETS, MEMBER_BUCKETS } from "../engine/analyse.ts";
import type { Graph } from "../engine/build.ts";
import type { DeclKey } from "../engine/decl-key.ts";
import { declKeyParts } from "../engine/decl-key.ts";
import { nodeAt } from "../engine/declared.ts";
import { tableCalls } from "../engine/drizzle-rows.ts";
import type { Verdict } from "../engine/field-sort.ts";
import type { LibraryNames } from "../engine/library-names.ts";
import { libraryNames } from "../engine/library-names.ts";
import type { LiteralEvidence, LiteralSearch } from "../engine/literal-hits.ts";
import { isLiteralName, ownSiteKey, rowsEvidence, searchedWord, searchLiterals } from "../engine/literal-hits.ts";
import type { NativeWorld } from "../engine/native.ts";
import { aliasTarget, childrenOf, declarationKeys, hasFlag, nameAt, TRIAL_STEPS, walkNodes } from "../engine/native.ts";
import type { GraphLog, GraphOptions } from "../engine/options.ts";
import { FRESH_BUILD } from "../engine/options.ts";
import { allOf, Resolver } from "../engine/resolve.ts";
import { READS, referenceRoles } from "../engine/roles.ts";
import type { WithSession } from "../engine/session.ts";
import { MEMBER_SITES, NO_SITES, session } from "../engine/session.ts";
import type { GraphKey } from "../engine/sites.ts";
import { declarationNameOf, handedToColumn, isDeclKey } from "../engine/sites.ts";
import { productReader } from "../engine/state.ts";
import { DOM_BUILD } from "../scans/dom/dom.ts";
import { judgeMembers, NO_RULINGS, verdictsByDecl } from "../scans/scan/judge.ts";
import type { FindingReferences } from "./verify.ts";
import { evenSample, referencesOf } from "./verify.ts";
/** The buckets whose findings name a declaration a delete can remove. */
export const TRIAL_BUCKETS = [
  "dead",
  "operator-only",
  "consumer-only",
  "testkit-only",
  "testkit-self-only",
  "tooling-only",
  "test-direct-only",
  "type-only",
  "ambient-unused",
  "member-write-only",
  "member-sent-only",
  "member-untouched",
] as const satisfies readonly Bucket[];
export type TrialBucket = (typeof TRIAL_BUCKETS)[number];

/** A trial's outcome: no new error and no literal hit of its name; no new error, but a hit of its name outside its own
 *  sites that can be a read the compiler does not see (a string key, a JSON key); only sites the delete removes with it; a product read find-references names, with
 *  no compile; a product reader the compile found; readers outside the product only; no trial ran; or a member the
 *  delete cannot decide, a product read of its name sitting on a related type's own declaration (BLIND_SHAPES).
 *  @remarks Every verdict is a typecheck's: `compile-clean` says no site the compiler sees reads the member, never that
 *  the delete is safe. The tests and CI judge that on the removal commit ({@link TRIAL_PROVES}). */
export const TRIAL_VERDICTS = [
  "compile-clean",
  "compile-clean-literal",
  "named-only",
  "refuted-references",
  "refuted",
  "refuted-test-only",
  "unresolved",
  "blind",
] as const;
type TrialVerdict = (typeof TRIAL_VERDICTS)[number];

/** What a trial proves, as every report of one states it. */
export const TRIAL_PROVES = "each verdict is a typecheck of the delete alone: the tests and CI run on the removal commit";

/** The shapes of read a delete cannot test, each through another type's declaration of the member's name. */
export const BLIND_SHAPES = ["optional-slot", "redeclared-member"] as const;
type BlindShape = (typeof BLIND_SHAPES)[number];

// One such declaration a product read sits on, by `file:line`.
interface BlindRead {
  readonly shape: BlindShape;
  readonly at: string;
}

// What a new error's site does to the removed declaration. A key names it by a string the site holds; `emptied` is where
// a holder the delete left with no member no longer fits; `cascade` is a use of a binding whose own initializer the
// delete broke, so the binding lost the narrowing its declared type took from that initializer.
export const SITE_KINDS = ["write", "binding", "key", "emptied", "cascade", "read"] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

// One error the removal added: `file:line` in the unedited tree, its TypeScript code, its site kind, whether the site
// is product source and its text; a cascade's `cause` is the `file:line` of the write that broke the binding.
interface TrialError {
  readonly at: string;
  readonly code: number;
  readonly kind: SiteKind;
  readonly product: boolean;
  readonly text: string;
  readonly cause: string | null;
}

// One span a delete removed, by its repository-relative file.
interface Removal {
  readonly file: string;
  readonly text: string;
}

// One candidate's trial: the product reads find-references named (`file:line`), what the delete removed, the files it
// checked, the errors it added, how many snapshots held it and whether tsc reports it unused.
export interface Trial {
  readonly bucket: TrialBucket;
  readonly label: string;
  readonly verdict: TrialVerdict;
  readonly references: readonly string[];
  readonly removed: readonly Removal[];
  readonly checked: readonly string[];
  readonly errors: readonly TrialError[];
  readonly compiles: number;
  readonly tsUnused: boolean;
  readonly note: string | null;
  /** For a compile-clean candidate, the hits of its name outside its own sites and off other declarations of the name,
   *  the ones that can be a read first: the reason for compile-clean-literal, else an annotation on compile-clean. */
  readonly literal: LiteralEvidence["hits"];
  /** The declarations that make a member candidate's trial undecidable: another type's own declaration of its name
   *  that a product read resolves to and the holder's values flow into or out of. Empty unless the verdict is `blind`. */
  readonly blind: readonly BlindRead[];
}

/** Where a run keeps each trial as it lands, and the trials an earlier run of the same tree already kept. */
export interface TrialLedger {
  readonly recorded: (bucket: TrialBucket, key: DeclKey) => Trial | undefined;
  readonly record: (bucket: TrialBucket, key: DeclKey, trial: Trial) => void;
}

/** The trial's phases, in run order. */
export const TRIAL_PHASES = ["references", "unused", ...TRIAL_STEPS, "attribution", "literal"] as const;
type TrialPhase = (typeof TRIAL_PHASES)[number];

// One phase's wall time and the compiler requests it sent, with their server and round-trip time; the request
// figures are zero unless the world collects timing.
interface PhaseCost {
  readonly ms: number;
  readonly requests: number;
  readonly serverMs: number;
  readonly roundTripMs: number;
}

/** Where TypeScript's unused-code diagnostics and the graph stand on one declaration. */
export const CONTROL_SIDES = ["agree", "ts-only", "graph-only", "graph-unjudged"] as const;
type ControlSide = (typeof CONTROL_SIDES)[number];

// One control row: the declaration's `file:line` and name, TypeScript's code (null when it reports nothing) and the
// graph's bucket, `live`, or the kind of declaration it does not judge.
interface ControlRow {
  readonly side: ControlSide;
  readonly at: string;
  readonly name: string;
  readonly code: number | null;
  readonly graph: string;
}

/** How many snapshots the trial made, and how many of them checked every file because an edited file reaches the whole
 *  program (`everywhere`), with the file each such reach came through: a script file in the edit's import closure, a
 *  global or augmentation the import graph cannot narrow, by repository path. */
interface TrialReach {
  readonly snapshots: number;
  readonly everywhere: number;
  readonly via: Readonly<Record<string, number>>;
}

/** The trials of every named bucket's findings, the unused-diagnostics control when asked, the snapshots' reach, and
 *  each phase's cost. */
export interface TrialReport {
  /** {@link TRIAL_PROVES}. */
  readonly proves: typeof TRIAL_PROVES;
  /** The tracked files the literal pass searched, or null for a root with no git index, where compile-clean is the
   *  compile's word alone. */
  readonly literalFiles: number | null;
  readonly trials: readonly Trial[];
  /** Empty unless the run asked for the control. */
  readonly control: readonly ControlRow[];
  readonly reach: TrialReach;
  readonly phases: Readonly<Record<TrialPhase, PhaseCost>>;
}

// An object literal writes a property its type no longer has.
const EXCESS_PROPERTY = 2353;
const EXCESS_PROPERTY_SUGGESTED = 2561;
const WRITE_CODES: ReadonlySet<number> = new Set([EXCESS_PROPERTY, EXCESS_PROPERTY_SUGGESTED]);

const sameSpan = (a: Node, b: Node): boolean => a.pos === b.pos && a.end === b.end && a.kind === b.kind;

const TRAILING_COMMA = /^\s*,/u;

// The comma-separated list a node sits in: an object literal's properties, an enum's members, a declaration list or an
// export list.
function commaList(node: Node): readonly Node[] | undefined {
  const { parent } = node;
  if (isObjectLiteralExpression(parent)) {
    return parent.properties;
  }
  if (isEnumDeclaration(parent)) {
    return parent.members;
  }
  if (isNamedExports(parent)) {
    return parent.elements;
  }
  return isVariableDeclarationList(parent) ? parent.declarations : undefined;
}

const wholeOf = (node: Node): Splice => ({ start: node.pos, end: node.end, text: "" });

// The span a delete removes: the whole node with its leading trivia, its statement when it is a declaration or export
// list's only entry, and in a comma-separated list the comma after it, else the one before it. A type or class member
// holds its own separator.
function deletion(source: SourceFile, node: Node): Splice {
  const { parent } = node;
  if (isVariableDeclaration(node) && isVariableDeclarationList(parent) && parent.declarations.length === 1 && isVariableStatement(parent.parent)) {
    return wholeOf(parent.parent);
  }
  if (isExportSpecifier(node) && isNamedExports(parent) && parent.elements.length === 1) {
    return wholeOf(parent.parent);
  }
  const list = commaList(node);
  const at = list?.findIndex((entry) => sameSpan(entry, node)) ?? -1;
  if (list === undefined || at === -1) {
    return wholeOf(node);
  }
  const next = list[at + 1];
  if (next !== undefined) {
    return { start: node.pos, end: next.pos, text: "" };
  }
  const comma = TRAILING_COMMA.exec(source.text.slice(node.end))?.[0].length ?? 0;
  const previous = list[at - 1];
  return { start: previous === undefined ? node.pos : previous.end, end: node.end + comma, text: "" };
}

const exported = (declaration: Declaration): boolean => hasFlag(getCombinedModifierFlags(declaration), ModifierFlags.Export);

// The import or export declaration a node sits in.
function moduleSite(node: Node | undefined): Node | undefined {
  for (let at = node; at !== undefined && !isSourceFile(at); at = at.parent) {
    if (isImportDeclaration(at) || isExportDeclaration(at) || isExportAssignment(at)) {
      return at;
    }
  }
  return undefined;
}

// The local names an import declaration binds: its default, its namespace and each named specifier.
function importBindings(statement: Node): readonly Node[] {
  if (!isImportDeclaration(statement)) {
    return [];
  }
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;
  const own = clause?.name === undefined ? [] : [clause.name];
  if (bindings === undefined) {
    return own;
  }
  return [...own, ...(isNamespaceImport(bindings) ? [bindings.name] : bindings.elements.map(({ name }) => name))];
}

/** The deepest node that starts at `pos`. */
export function touching(source: SourceFile, pos: number): Node | undefined {
  let found: Node | undefined;
  const visit = (node: Node): boolean => {
    if (node.pos > pos || node.end <= pos) {
      return false;
    }
    if (node.getStart(source) === pos) {
      found = node;
    }
    return true;
  };
  walkNodes(childrenOf(source), visit);
  return found;
}

const firstLine = (text: string): string => text.split("\n")[0] ?? text;

// An error's site that only stores into the member, by the graph's own roles: the target of `=`, of a discarded `+=`
// or bump, or a destructuring slot. A logical `??=` or a bump whose value is used also reads.
const storesOnly = (name: Node): boolean => !referenceRoles(name).some((role) => READS.has(role));

// An error's site that names the member by a string in a type, such as a `Pick` argument or an indexed access: a type
// reads no data. A string value can reach an access that reads (`field(made, "b")`), and so can a call's type argument,
// so neither is a key use.
function namesKey(name: Node): boolean {
  if (!(isStringLiteral(name) && isLiteralTypeNode(name.parent))) {
    return false;
  }
  let at: Node = name.parent;
  while (isUnionTypeNode(at.parent) || isParenthesizedTypeNode(at.parent) || isTupleTypeNode(at.parent) || isArrayTypeNode(at.parent)) {
    at = at.parent;
  }
  const holder = at.parent;
  const typed = isCallExpression(holder) || isNewExpression(holder) || isTaggedTemplateExpression(holder) ? (holder.typeArguments ?? []) : [];
  return !typed.some((argument) => sameSpan(argument, at));
}

// An error's site at an object literal's property name, or at the name a declaration binds an object literal to: the
// literal writes the member, and the error says the write no longer fits its slot, as when a union arm loses its
// discriminant and the literal matches no arm.
function writesLiteral(name: Node): boolean {
  const { parent } = name;
  if (isVariableDeclaration(parent)) {
    return sameSpan(parent.name, name) && parent.initializer !== undefined && isObjectLiteralExpression(parent.initializer);
  }
  return (isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent)) && sameSpan(parent.name, name) && isObjectLiteralExpression(parent.parent);
}

/** What a new error's site does when an edit, not a delete, added it: breaks an import or export binding, writes (an
 *  excess property, or a site that only stores), names a key in a type, or reads. A delete's `emptied` and `cascade`
 *  need the deleted member, which an edit has none of. */
export function editedSiteKind(code: number, named: Node | undefined): SiteKind {
  if (moduleSite(named) !== undefined) {
    return "binding";
  }
  return WRITE_CODES.has(code) || (named !== undefined && storesOnly(named)) ? "write" : unstoredKind(named);
}

// What an error's site that no store reaches does: writes a literal property, names the member as a key, or reads it.
function unstoredKind(named: Node | undefined): SiteKind {
  if (named === undefined) {
    return "read";
  }
  if (writesLiteral(named)) {
    return "write";
  }
  return namesKey(named) ? "key" : "read";
}

// The parts of a literal a write error can sit in on its way up to the declaration that binds the literal.
const inLiteral = (node: Node): boolean =>
  isObjectLiteralExpression(node) ||
  isPropertyAssignment(node) ||
  isShorthandPropertyAssignment(node) ||
  isArrayLiteralExpression(node) ||
  isParenthesizedExpression(node);

// The annotated declaration a write's literal initializes, as `const none: Prefix = { action: "none", format }`: a union
// declared type narrows the binding by its initializer only while the initializer fits it, so the write's failure
// widens every later use of the binding back to the declared type.
function boundBy(write: Node | undefined): VariableDeclaration | undefined {
  let at = write;
  while (at !== undefined && !isVariableDeclaration(at.parent) && inLiteral(at.parent)) {
    at = at.parent;
  }
  const declaration = at?.parent;
  return at !== undefined &&
    declaration !== undefined &&
    isVariableDeclaration(declaration) &&
    declaration.type !== undefined &&
    isIdentifier(declaration.name) &&
    declaration.initializer !== undefined &&
    sameSpan(declaration.initializer, at)
    ? declaration
    : undefined;
}

// The identifiers under a node spelled `text`.
function namesUnder(node: Node, text: string): readonly Node[] {
  const out: Node[] = [];
  const visit = (at: Node): boolean => {
    if (isIdentifier(at) && at.text === text) {
      out.push(at);
    }
    return true;
  };
  walkNodes([node], visit);
  return out;
}

// Whether any name under a node spells the member.
function spellsUnder(node: Node, name: string): boolean {
  let found = false;
  // once one spells it, every later node is entered and left unwalked, as the recursion stopped descending
  walkNodes([node], (at) => {
    found ||= spells(at, name);
    return !found;
  });
  return found;
}

// A candidate's name, and whether its delete empties its holder and every coupled copy's.
interface DeletedMember {
  readonly name: string | null;
  readonly emptied: boolean;
}
const NO_MEMBER: DeletedMember = { name: null, emptied: false };

// A member declaration's name, when it is an identifier or a string.
function memberName(member: Node | undefined): string | null {
  const name = member === undefined ? undefined : declarationNameOf(member);
  return name !== undefined && (isIdentifier(name) || isStringLiteral(name)) ? name.text : null;
}

// Whether a member is its holder's only member, so its delete empties the holder.
function soleMember(member: Node | undefined): boolean {
  const holder = member === undefined ? undefined : holderOf(member);
  return holder !== undefined && membersOf(holder).length === 1;
}

// An error at an object literal that spells the member's key: the literal writes the member and no longer fits its slot.
const spelledByLiteral = (named: Node | undefined, name: string | null): boolean =>
  named !== undefined &&
  name !== null &&
  isObjectLiteralExpression(named) &&
  named.properties.some((property) => {
    const key = declarationNameOf(property);
    return key !== undefined && spells(key, name);
  });

// A holder's own members: an interface's, a class's, an object literal's or a type literal's.
function membersOf(holder: Node): readonly Node[] {
  if (isInterfaceDeclaration(holder) || isClassDeclaration(holder) || isClassExpression(holder) || isTypeLiteralNode(holder)) {
    return holder.members;
  }
  return isObjectLiteralExpression(holder) ? holder.properties : [];
}

// Whether an error's site spells the member's name, as an identifier or a string.
const spells = (named: Node | undefined, name: string): boolean =>
  named !== undefined && (isIdentifier(named) || isStringLiteral(named)) && named.text === name;

// The edits a delete makes, by repository-relative file.
type Edits = ReadonlyMap<string, readonly Splice[]>;

// One finding ready to trial: its bucket, its declaration's key, the edits that delete it, its find-references
// occurrences and tsc's unused verdict.
interface Candidate {
  readonly bucket: TrialBucket;
  readonly finding: Finding;
  readonly key: DeclKey;
  readonly edits: Edits;
  readonly occurrences: readonly Node[];
  readonly tsUnused: boolean;
}

// One finding's trial with the references its find-references pass gave, its bucket and its graph key.
interface Compiled {
  readonly trial: Trial;
  readonly references: FindingReferences | undefined;
  readonly bucket: TrialBucket;
  readonly key: GraphKey | null;
}

// The type a member belongs to: its interface, class or object literal, or the type literal with the intersection and
// parentheses it sits in, so `Row & { extra?: number }` is the whole row.
function holderOf(member: Node): Node | undefined {
  const { parent } = member;
  if (isInterfaceDeclaration(parent) || isClassDeclaration(parent) || isClassExpression(parent) || isObjectLiteralExpression(parent)) {
    return parent;
  }
  if (!isTypeLiteralNode(parent)) {
    return undefined;
  }
  let holder: Node = parent;
  while (isIntersectionTypeNode(holder.parent) || isParenthesizedTypeNode(holder.parent)) {
    holder = holder.parent;
  }
  return holder;
}

const isOptionalMember = (node: Node): boolean =>
  (isPropertySignatureDeclaration(node) || isPropertyDeclaration(node)) && node.postfixToken?.kind === SyntaxKind.QuestionToken;

// One product read of `word` for each distinct set of other declarations it resolves to, as the node it names.
function otherReadSites(world: NativeWorld, search: LiteralSearch, word: string, own: ReadonlySet<string>): readonly Node[] {
  const sites = new Map<string, Node>();
  for (const hit of search.hits.get(word) ?? []) {
    const goes = (search.resolved.get(hit) ?? []).filter((key) => !own.has(key)).join(",");
    const read = hit.kind === "read" || hit.kind === "call";
    const source = goes === "" || sites.has(goes) || !read || hit.scope !== "product" ? undefined : world.source(hit.file);
    const site = source === undefined || hit.offset === null ? undefined : nameAt(source, hit.offset);
    if (site !== undefined) {
      sites.set(goes, site);
    }
  }
  return [...sites.values()];
}

// The member declarations each group of read sites resolves to, other than the member's own, with the type each belongs to.
function twinMembers(
  world: NativeWorld,
  sites: readonly (readonly Node[])[],
  own: readonly ReadonlySet<string>[],
): readonly (readonly { readonly node: Node; readonly holder: Node }[])[] {
  const symbols = world.symbolsAt(sites.flat());
  let next = 0;
  const handles = sites.map((group, at) => {
    const found = new Map<string, NodeHandle>();
    for (const _site of group) {
      for (const handle of symbols[next++]?.declarations ?? []) {
        const key = `${handle.path}#${handle.index}`;
        if (own[at]?.has(key) !== true) {
          found.set(key, handle);
        }
      }
    }
    return [...found.values()];
  });
  const nodes = world.batch(handles.flat().map((handle) => handle.resolve.gen()));
  let taken = 0;
  return handles.map((group) =>
    group.flatMap(() => {
      const node = nodes[taken++];
      const holder = node === undefined ? undefined : holderOf(node);
      return node === undefined || holder === undefined ? [] : [{ node, holder }];
    }),
  );
}

// An added error no single candidate of its group owns.
const UNOWNED = -1;
const MS_PER_MINUTE = 60_000;
// The rate a progress line divides by never starts below this, so the first group does not print a huge rate.
const MIN_MINUTES = 1 / 60;

// A snapshot pays a fixed price whatever it deletes (a fresh program, every checked file rechecked), so the candidates
// of many declaring files share one, and only a group with an error splits. The cap bounds one snapshot's edited and
// checked files on a whole-tree run.
const GROUP_CANDIDATES = 256;

/** What each progress line of a trial group starts with, so a failure can name the group it came on. */
export const TRIAL_GROUP = "trial group";

/** What a failed run's last log line starts with: its kept trials never met the literal and blind passes. */
export const TRIAL_NO_VERDICT = "NO VERDICT";

const unresolvedTrial = (
  { bucket, finding, tsUnused }: { readonly bucket: TrialBucket; readonly finding: Finding; readonly tsUnused: boolean },
  note: string,
  compiles = 0,
): Trial => ({
  bucket,
  label: finding.label,
  verdict: "unresolved",
  references: [],
  removed: [],
  checked: [],
  errors: [],
  compiles,
  tsUnused,
  note,
  literal: [],
  blind: [],
});

// Each file's splices from several deletes, overlapping ones joined: two neighbours in a comma list each take the comma
// between them.
function mergeEdits(all: readonly Edits[]): Edits {
  const byFile = new Map<string, Splice[]>();
  for (const [file, splices] of all.flatMap((edits) => [...edits])) {
    byFile.getOrInsert(file, []).push(...splices);
  }
  return new Map(
    [...byFile].map(([file, splices]) => {
      const joined: Splice[] = [];
      for (const splice of splices.toSorted((a, b) => a.start - b.start)) {
        const last = joined.at(-1);
        if (last !== undefined && splice.start < last.end) {
          joined[joined.length - 1] = { start: last.start, end: Math.max(last.end, splice.end), text: "" };
        } else {
          joined.push(splice);
        }
      }
      return [file, joined];
    }),
  );
}

// Whether a site is an object literal's key, which the resolver places on the member its slot names.
function isLiteralKey(site: Node): boolean {
  const { parent } = site;
  const isKey = (isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent) || isMethodDeclaration(parent)) && sameSpan(parent.name, site);
  return isKey && isObjectLiteralExpression(parent.parent);
}

// A declaration a module can export: a statement of its file, or a variable of one.
const isTopLevel = (node: Node): boolean => isSourceFile(node.parent) || (isVariableDeclarationList(node.parent) && isSourceFile(node.parent.parent.parent));

// Each key's partners, in pair order.
function grouped(pairs: readonly (readonly [DeclKey, DeclKey])[]): ReadonlyMap<DeclKey, readonly DeclKey[]> {
  const out = new Map<DeclKey, DeclKey[]>();
  for (const [from, to] of pairs) {
    out.getOrInsert(from, []).push(to);
  }
  return out;
}

// One shared snapshot: its candidates and the files any of them can break, sorted.
interface Pack {
  readonly items: readonly Candidate[];
  readonly checked: readonly string[];
}

// The index of the first entry of `sorted` (ascending by `start`) that starts after `at`.
function firstStartingAfter(sorted: readonly { readonly start: number }[], at: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((sorted[middle]?.start ?? 0) <= at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

// One candidate's find-references occurrence in a file, with the furthest end among it and every occurrence before it.
interface OccurrenceSpan {
  readonly start: number;
  readonly end: number;
  readonly owner: number;
  readonly reach: number;
}

// Every candidate's occurrences, by repository-relative file and in start order.
function occurrenceSpans(world: NativeWorld, items: readonly Candidate[]): ReadonlyMap<string, readonly OccurrenceSpan[]> {
  const byFile = new Map<string, Omit<OccurrenceSpan, "reach">[]>();
  for (const [owner, item] of items.entries()) {
    for (const node of item.occurrences) {
      const source = node.getSourceFile();
      byFile.getOrInsert(world.fileOfSource(source), []).push({ start: node.getStart(source), end: node.end, owner });
    }
  }
  return new Map(
    [...byFile].map(([file, spans]) => {
      const sorted: OccurrenceSpan[] = [];
      for (const span of spans.toSorted((a, b) => a.start - b.start)) {
        sorted.push({ ...span, reach: Math.max(sorted.at(-1)?.reach ?? 0, span.end) });
      }
      return [file, sorted];
    }),
  );
}

// The candidates whose occurrences hold a position: only one that starts at or before it can, and the walk back stops
// where no earlier occurrence reaches past it.
function holding(spans: readonly OccurrenceSpan[], pos: number): ReadonlySet<number> {
  const owners = new Set<number>();
  for (let at = firstStartingAfter(spans, pos) - 1; at >= 0 && (spans[at]?.reach ?? 0) > pos; at -= 1) {
    const span = spans[at];
    if (span !== undefined && pos < span.end) {
      owners.add(span.owner);
    }
  }
  return owners;
}

/** The trial session over one built graph and its world. */
class Trials {
  readonly #graph: Graph;
  readonly #world: NativeWorld;
  readonly #root: string;
  readonly #imports: ImportGraph;
  readonly #base = new Map<string, readonly Diagnostic[]>();
  readonly #compiles = new Map<Candidate, number>();
  #snapshots = 0;
  readonly #phases: Phases;
  #seen: { readonly checked: number; readonly projects: readonly ProjectId[] }[] = [];
  // The snapshots whose checked set was every file, each counted under the file its reach came through.
  readonly #everywhere = new Map<string, number>();
  // Each edited file's readers, repository-relative; a file whose edit reaches everywhere is held in #allFiles instead.
  readonly #readers = new Map<string, readonly string[]>();
  #allFiles: readonly string[] | null = null;
  readonly #nodes = new Map<DeclKey, Node | undefined>();
  readonly #touched = new WeakMap<SourceFile, Map<number, Node | undefined>>();
  #resolver: Resolver | null = null;
  // Each type member's zod twin keys (build.ts #settleTwins): the schema that writes the member's own wire copy.
  readonly #twinKeys = new Map<DeclKey, DeclKey[]>();
  // Each member's flow slots that are member findings too: a port or wire copy the member's value fills, unread itself.
  readonly #findingSlots = new Map<DeclKey, DeclKey[]>();
  // Each member's checked schema keys (build.ts #settleTwins), and each such key's members: a union output's key pairs
  // with the same-named member of every arm.
  readonly #checksOf: ReadonlyMap<DeclKey, readonly DeclKey[]>;
  readonly #checked: ReadonlyMap<DeclKey, readonly DeclKey[]>;
  readonly #findings: ReadonlySet<DeclKey>;
  readonly #isTable: (node: Node) => boolean;
  readonly #names: LibraryNames;

  constructor(graph: Graph, world: NativeWorld, { root, analysis }: { readonly root: string; readonly analysis: Analysis }, phases: Phases) {
    this.#graph = graph;
    for (const [schema, member] of graph.facts.twins) {
      this.#twinKeys.getOrInsert(member, []).push(schema);
    }
    this.#checked = grouped(graph.facts.checks);
    this.#checksOf = grouped(graph.facts.checks.map(([schema, member]) => [member, schema]));
    const findings = new Set(MEMBER_BUCKETS.flatMap((bucket) => analysis[bucket].flatMap(({ key }) => (key !== null && isDeclKey(key) ? [key] : []))));
    this.#findings = findings;
    for (const [slot, values] of graph.facts.flows) {
      for (const value of findings.has(slot) ? values : []) {
        if (value !== slot && findings.has(value)) {
          this.#findingSlots.getOrInsert(value, []).push(slot);
        }
      }
    }
    this.#world = world;
    this.#root = root;
    this.#phases = phases;
    this.#imports = ImportGraph.build(world.program, (requests) => world.batch(requests), world.files, world.resolvedImports());
    this.#isTable = tableCalls(world);
    this.#names = libraryNames(world);
  }

  // A read a Drizzle write copies into a column, or a table definition holds: the column judges it, as the graph does.
  #columnCopy(name: Node): boolean {
    return handedToColumn(name, this.#isTable, this.#names);
  }

  #absolute(file: string): string {
    return `${this.#root}/${file}`;
  }

  #relative(diagnostic: Diagnostic): string {
    return diagnostic.fileName === undefined ? "" : relative(this.#root, diagnostic.fileName);
  }

  /** Whether tsc reports each declaration name unused in the base program: a reportsUnnecessary suggestion or error
   *  that starts at it. One round reads both lists for every named file, and the semantic list seeds the base errors. */
  tsUnused(names: readonly (Node | undefined)[]): readonly boolean[] {
    const files = [...new Set(names.flatMap((name) => (name === undefined ? [] : [this.#world.fileOfSource(name.getSourceFile())])))].filter(
      (file) => !this.#base.has(file),
    );
    const { program } = this.#world;
    const absolute = files.map((file) => this.#absolute(file));
    const [suggestions = [], semantic = []] =
      files.length === 0 ? [] : this.#world.batch([program.getSuggestionDiagnostics.gen(absolute), program.getSemanticDiagnostics.gen(absolute)]);
    this.#seedBase(files, semantic);
    const unused = new Set(
      [...suggestions, ...files.flatMap((file) => this.#base.get(file) ?? [])]
        .filter(({ reportsUnnecessary }) => reportsUnnecessary === true)
        .map((diagnostic) => `${this.#relative(diagnostic)}:${String(diagnostic.pos)}`),
    );
    return names.map(
      (name) => name !== undefined && unused.has(`${this.#world.fileOfSource(name.getSourceFile())}:${String(name.getStart(name.getSourceFile()))}`),
    );
  }

  #seedBase(files: readonly string[], found: readonly Diagnostic[]): void {
    const byFile = new Map<string, Diagnostic[]>(files.map((file) => [file, []]));
    for (const diagnostic of found) {
      byFile.get(this.#relative(diagnostic))?.push(diagnostic);
    }
    for (const [file, diagnostics] of byFile) {
      this.#base.set(file, diagnostics);
    }
  }

  // The base program's errors on each file, read once per file in one request for every file not yet read.
  #baseErrors(files: readonly string[]): readonly Diagnostic[] {
    const missing = files.filter((file) => !this.#base.has(file));
    if (missing.length > 0) {
      this.#seedBase(missing, this.#world.program.getSemanticDiagnostics(missing.map((file) => this.#absolute(file))));
    }
    return files.flatMap((file) => this.#base.get(file) ?? []);
  }

  #line(file: string, pos: number, diagnostic: Diagnostic): number {
    const source = this.#world.source(file);
    const held = source ?? (diagnostic.fileName === undefined ? null : readEditorText(diagnostic.fileName));
    return held === null ? (diagnostic.startPosition?.line ?? 0) + 1 : editorLineOf(held, pos);
  }

  /** Trial a group of candidates: all deleted in one snapshot, the files any of them can break checked once, and each
   *  added error attributed to the candidate whose occurrence spans its site, else whose declaration its site resolves
   *  to in the base program.
   *  @remarks A group whose edit does not parse, or with an error no single candidate owns, splits in half and each
   *  half is tried alone. One deleted candidate can mask another's error (the checker reports one excess property per
   *  object literal), so a candidate left without an error while others have some is tried again without them; a
   *  candidate is compile-clean only by a trial that added no error at all. */
  group(items: readonly Candidate[], checked?: readonly string[]): readonly Trial[] {
    if (items.length === 0) {
      return [];
    }
    const outcome = this.#check(items, checked);
    if (items.length > 1 && (outcome.syntax !== null || outcome.owners.includes(UNOWNED))) {
      const half = Math.ceil(items.length / 2);
      return [...this.group(items.slice(0, half)), ...this.group(items.slice(half))];
    }
    const written = this.#writtenMembers(outcome.added, outcome.owners);
    const deleted = items.map(({ key }) => ({ name: memberName(this.nodeOf(key)), emptied: this.#empties(key) }));
    // Every candidate's errors and cascades settle in shared rounds, not a round trip per error or per candidate.
    const owned = this.#world.batch(
      items.map((_, at) => {
        const mine = outcome.added.filter((_added, x) => outcome.owners[x] === at);
        const inWrite = mine.map((added) => written.some((member) => member.owner === at && member.holds(added)));
        return this.#ownErrors(mine, inWrite, deleted[at] ?? NO_MEMBER);
      }),
    );
    const errorsOf = (at: number): readonly TrialError[] => owned[at] ?? [];
    const quiet = items.filter((_, at) => errorsOf(at).length === 0);
    const again = outcome.added.length > 0 && quiet.length > 0 ? new Map(this.group(quiet).map((trial, at) => [quiet[at], trial])) : null;
    return items.map((item, at) => {
      const removed = this.#removed(item.edits);
      const compiles = this.#compiles.get(item) ?? 0;
      if (outcome.syntax !== null) {
        return { ...unresolvedTrial(item, `the delete edit does not parse: ${outcome.syntax}`, compiles), removed };
      }
      const retried = again?.get(item);
      if (retried !== undefined) {
        return retried;
      }
      const errors = errorsOf(at);
      return {
        bucket: item.bucket,
        label: item.finding.label,
        verdict: verdictOf(errors),
        references: [],
        removed,
        checked: outcome.checked,
        errors,
        compiles,
        tsUnused: item.tsUnused,
        note: null,
        literal: [],
        blind: [],
      };
    });
  }

  // One snapshot with every candidate of a group deleted: the first syntax error of an edited file, else the errors it
  // added and which candidate owns each.
  #check(
    items: readonly Candidate[],
    packed: readonly string[] | undefined,
  ): {
    readonly syntax: string | null;
    readonly added: readonly AddedError[];
    readonly owners: readonly number[];
    readonly checked: readonly string[];
  } {
    const edits = mergeEdits(items.map((item) => item.edits));
    const edited = [...edits.keys()];
    const checked = packed ?? this.#checkedFor(edited);
    const via = edited.map((file) => this.#imports.everywhereVia(this.#absolute(file), false)).find((file) => file !== undefined);
    if (via !== undefined) {
      this.#everywhere.set(relative(this.#root, via), (this.#everywhere.get(relative(this.#root, via)) ?? 0) + 1);
    }
    const base = this.#baseErrors(checked);
    const texts = Object.fromEntries(edited.map((file) => [this.#absolute(file), spliced(this.#world.source(file)?.text ?? "", edits.get(file) ?? [])]));
    this.#snapshots += 1;
    for (const item of items) {
      this.#compiles.set(item, (this.#compiles.get(item) ?? 0) + 1);
    }
    // Both lists in one round: an edit that does not parse discards the semantic list.
    const {
      answers: [syntax = [], semantic = []],
      projects,
    } = this.#world.trial(
      texts,
      (program) => [
        program.getSyntacticDiagnostics.gen(edited.map((file) => this.#absolute(file))),
        program.getSemanticDiagnostics.gen(checked.map((file) => this.#absolute(file))),
      ],
      (step, work) => this.#phases.time(step, work),
    );
    this.#seen.push({ checked: checked.length, projects });
    const [first] = syntax;
    const added = addedErrors(base, semantic, new Map([...edits].map(([file, splices]) => [this.#absolute(file), splices]))).filter(
      ({ diagnostic }) => diagnostic.reportsUnnecessary !== true,
    );
    return {
      syntax: first === undefined ? null : firstLine(first.text),
      added,
      owners: items.length === 1 ? added.map(() => 0) : this.#phases.time("attribution", () => this.#owners(items, added)),
      checked,
    };
  }

  // The files a snapshot that edits these files checks: the edited ones and each file an edit of them can break.
  #checkedFor(edited: readonly string[]): readonly string[] {
    const readers = edited.flatMap((file) => this.#readersOf(file));
    return [...new Set([...edited, ...readers])].filter((file) => this.#world.has(file)).sort();
  }

  // One edited file's readers, read once. An edit that reaches everywhere is read by every file, one list for all.
  #readersOf(file: string): readonly string[] {
    const absolute = this.#absolute(file);
    if (this.#imports.everywhereVia(absolute, false) !== undefined) {
      this.#allFiles ??= this.#world.files.map((source) => relative(this.#root, source.fileName));
      return this.#allFiles;
    }
    return this.#readers.getOrInsertComputed(file, () => this.#imports.readers(absolute, false).map((at) => relative(this.#root, at)));
  }

  /** How many snapshots the trial made, and how many checked every file, by the file the reach came through. */
  get reach(): TrialReach {
    return {
      snapshots: this.#snapshots,
      everywhere: [...this.#everywhere.values()].reduce((sum, count) => sum + count, 0),
      via: Object.fromEntries([...this.#everywhere].sort(([a], [b]) => a.localeCompare(b))),
    };
  }

  // The deepest node that starts at `pos` in a source, read once per place: an error's site is asked by its owner, its
  // write, its own placing and its cascade.
  #touching(source: SourceFile, pos: number): Node | undefined {
    return this.#touched.getOrInsertComputed(source, () => new Map()).getOrInsertComputed(pos, () => touching(source, pos));
  }

  // Each snapshot since the last call: its checked-file count and, past the one merged project, every project it built.
  #takeSeen(): string {
    const seen = this.#seen;
    this.#seen = [];
    const extra = seen.flatMap(({ projects }) => (projects.length > 1 ? projects : []));
    return `checked ${seen.map(({ checked }) => String(checked)).join(",")} projects ${seen.map(({ projects }) => String(projects.length)).join(",")}${extra.length === 0 ? "" : ` (${[...new Set(extra)].join(" ")})`}`;
  }

  #removed(edits: Edits): readonly Removal[] {
    return [...edits].flatMap(([file, splices]) => splices.map(({ start, end }) => ({ file, text: this.#world.source(file)?.text.slice(start, end) ?? "" })));
  }

  // Which candidate each added error belongs to: the one whose find-references occurrence holds the error's start,
  // else the one whose declaration the site resolves to in the base program.
  #owners(items: readonly Candidate[], added: readonly AddedError[]): readonly number[] {
    const spans = occurrenceSpans(this.#world, items);
    const byReference = added.map(({ diagnostic, pos }) => {
      const matches = holding(spans.get(this.#relative(diagnostic)) ?? [], pos);
      const [only] = matches;
      return matches.size === 1 ? (only ?? UNOWNED) : UNOWNED;
    });
    const rest = added.filter((_, at) => byReference[at] === UNOWNED);
    const bySymbol = rest.length === 0 ? [] : this.#symbolOwners(items, rest);
    let next = 0;
    return byReference.map((owner) => (owner === UNOWNED ? (bySymbol[next++] ?? UNOWNED) : owner));
  }

  // The owner by the base symbol at each error's site, through an import alias or, for an object literal's key, the
  // member the resolver places it on.
  #symbolOwners(items: readonly Candidate[], added: readonly AddedError[]): readonly number[] {
    const world = this.#world;
    const sites = added.map(({ diagnostic, pos }) => {
      const source = world.source(this.#relative(diagnostic));
      return source === undefined ? undefined : this.#touching(source, pos);
    });
    const named = world.symbolsAt(sites.flatMap((site) => (site === undefined ? [] : [site])));
    this.#resolver ??= new Resolver(world);
    const literal = sites.map((site) => site !== undefined && isLiteralKey(site));
    const placed = this.#resolver.keys(sites.flatMap((site, at) => (site !== undefined && literal[at] === true ? [{ node: site }] : [])));
    const namedKeys = this.#resolver.declarations(named);
    let n = 0;
    let k = 0;
    return sites.map((site, at) => {
      const own = new Set<DeclKey>(site === undefined ? [] : (namedKeys[n++] ?? []));
      const resolution = literal[at] === true ? placed[k++] : null;
      for (const key of resolution?.outcome === "members" ? resolution.decls : []) {
        own.add(key);
      }
      const matches = items.flatMap((item, x) => (own.has(item.key) ? [x] : []));
      return matches.length === 1 ? (matches[0] ?? UNOWNED) : UNOWNED;
    });
  }

  /** The candidate's own span, its coupled copies' ({@link Trials.coupled}) and each export site that names it. */
  edits(key: DeclKey, node: Node, exportSites: readonly Node[]): Edits {
    const edits = new Map<string, Splice[]>();
    // Each file's kept splices by start too: they never overlap, so a new one can overlap only its two neighbours there.
    const ordered = new Map<string, Splice[]>();
    const add = (at: string, splice: Splice): void => {
      const list = edits.getOrInsert(at, []);
      const sorted = ordered.getOrInsert(at, []);
      const after = firstStartingAfter(sorted, splice.start);
      const before = sorted[after - 1];
      const next = sorted[after];
      const overlaps = (kept: Splice | undefined): boolean => kept !== undefined && kept.start < splice.end && splice.start < kept.end;
      if (!(overlaps(before) || overlaps(next))) {
        list.push(splice);
        sorted.splice(after, 0, splice);
      }
    };
    const { file } = declKeyParts(key);
    add(file, deletion(node.getSourceFile(), node));
    for (const copy of this.coupled(key)) {
      const copyNode = this.nodeOf(copy);
      if (copyNode !== undefined) {
        add(declKeyParts(copy).file, deletion(copyNode.getSourceFile(), copyNode));
      }
    }
    for (const site of exportSites) {
      const source = site.getSourceFile();
      add(this.#world.fileOfSource(source), isExportAssignment(site) ? wholeOf(site) : deletion(source, site));
    }
    return edits;
  }

  // The object literal members an excess-property error says write a deleted member, each with its owner: an error
  // inside one of them, such as a method parameter that lost its contextual type, is part of that write.
  #writtenMembers(
    added: readonly AddedError[],
    owners: readonly number[],
  ): readonly { readonly owner: number; readonly holds: (error: AddedError) => boolean }[] {
    return added.flatMap(({ diagnostic, pos }, x) => {
      const file = this.#relative(diagnostic);
      const source = WRITE_CODES.has(diagnostic.code) ? this.#world.source(file) : undefined;
      let member = source === undefined ? undefined : this.#touching(source, pos);
      while (member !== undefined && !isSourceFile(member) && !isObjectLiteralExpression(member.parent)) {
        member = member.parent;
      }
      if (member === undefined || isSourceFile(member)) {
        return [];
      }
      const { pos: start, end } = member;
      return [
        { owner: owners[x] ?? UNOWNED, holds: (error: AddedError) => this.#relative(error.diagnostic) === file && start <= error.pos && error.pos < end },
      ];
    });
  }

  // Whether the member has a coupled copy, and its delete empties its holder and every copy's holder.
  #empties(key: DeclKey): boolean {
    const copies = this.coupled(key);
    return copies.length > 0 && [key, ...copies].every((member) => soleMember(this.nodeOf(member)));
  }

  // One candidate's errors, each placed and then marked when it is a cascade of the candidate's writes.
  *#ownErrors(added: readonly AddedError[], inWrite: readonly boolean[], member: DeletedMember): APIRequestGenerator<readonly TrialError[]> {
    const errors = yield* allOf(added.map((error, at) => this.#error(error, inWrite[at] === true, member)));
    return yield* this.#cascades(
      added.flatMap((error, at) => {
        const placed = errors[at];
        return placed === undefined ? [] : [{ added: error, error: placed }];
      }),
      member,
    );
  }

  // A new error, placed at the reader when an import's own file reads the binding it breaks; `inWrite` says it sits in a
  // literal member that writes the deleted member; `member` is its name, and whether its delete empties its holder.
  *#error({ diagnostic, pos }: AddedError, inWrite: boolean, member: DeletedMember): APIRequestGenerator<TrialError> {
    const file = this.#relative(diagnostic);
    const base = { code: diagnostic.code, product: productReader(file), text: firstLine(diagnostic.text), cause: null };
    const at = `${file}:${String(this.#line(file, pos, diagnostic))}`;
    const source = this.#world.source(file);
    const named = source === undefined ? undefined : this.#touching(source, pos);
    const site = moduleSite(named);
    if (site === undefined) {
      const writes = inWrite || WRITE_CODES.has(diagnostic.code) || (named !== undefined && (storesOnly(named) || this.#columnCopy(named)));
      const kind = writes || spelledByLiteral(named, member.name) ? "write" : unstoredKind(named);
      return { ...base, at, kind: kind === "read" && member.emptied && member.name !== null && !spells(named, member.name) ? "emptied" : kind };
    }
    const reader = source === undefined ? undefined : yield* this.#bindingReader(source, site, pos);
    return reader === undefined
      ? { ...base, at, kind: "binding" }
      : { ...base, at: `${file}:${String(this.#line(file, reader.getStart(source), diagnostic))}`, kind: "read" };
  }

  // A candidate's errors with each read that is a write's cascade marked: the read's site uses, by the checker's symbol, a
  // binding whose literal initializer holds one of the candidate's writes, and names nothing that spells the member. The
  // failed write widened the binding to its declared type, which is the only reason that site no longer fits.
  *#cascades(errors: readonly { readonly added: AddedError; readonly error: TrialError }[], member: DeletedMember): APIRequestGenerator<readonly TrialError[]> {
    const sourceOf = (added: AddedError): SourceFile | undefined => this.#world.source(this.#relative(added.diagnostic));
    const bound = errors.flatMap(({ added, error }) => {
      const source = error.kind === "write" ? sourceOf(added) : undefined;
      const declaration = source === undefined ? undefined : boundBy(this.#touching(source, added.pos));
      return declaration === undefined || !isIdentifier(declaration.name) ? [] : [{ name: declaration.name, cause: error.at }];
    });
    if (bound.length === 0) {
      return errors.map(({ error }) => error);
    }
    const uses = errors.map(({ added, error }) => {
      const source = error.kind === "read" ? sourceOf(added) : undefined;
      const site = source === undefined ? undefined : this.#touching(source, added.pos);
      if (site === undefined || (member.name !== null && spellsUnder(site, member.name))) {
        return [];
      }
      return bound.flatMap(({ name }, binding) =>
        name.getSourceFile().path === site.getSourceFile().path ? namesUnder(site, name.text).map((node) => ({ node, binding })) : [],
      );
    });
    const { checker } = this.#world;
    const found = yield* checker.getSymbolAtLocation.gen([...bound.map(({ name }) => name), ...uses.flat().map(({ node }) => node)]);
    const symbols = yield* allOf(found.map((symbol) => aliasTarget(checker, symbol)));
    const keysOf = (at: number): readonly string[] => {
      const symbol = symbols[at];
      return symbol === undefined ? [] : declarationKeys(symbol);
    };
    const boundKeys = bound.map((_, at) => new Set(keysOf(at)));
    let next = bound.length;
    return errors.map(({ error }, x) => {
      let cause: string | null = null;
      for (const { binding } of uses[x] ?? []) {
        const resolves = keysOf(next++).some((key) => boundKeys[binding]?.has(key) === true);
        cause ??= resolves ? (bound[binding]?.cause ?? null) : null;
      }
      return cause === null ? error : { ...error, kind: "cascade", cause };
    });
  }

  // The first use, in its own file, of an import binding the delete breaks: the one specifier the error sits on, else
  // every binding of its import. An export binds nothing in its file, so it has none.
  *#bindingReader(source: SourceFile, statement: Node, pos: number): APIRequestGenerator<Node | undefined> {
    let specifier: Node | undefined = this.#touching(source, pos);
    while (specifier !== undefined && !isImportSpecifier(specifier) && specifier !== statement && !isSourceFile(specifier)) {
      specifier = specifier.parent;
    }
    const names = specifier !== undefined && isImportSpecifier(specifier) ? [specifier.name] : importBindings(statement);
    const groups = yield* allOf(names.map((name) => this.#world.referencedSymbolsOf(name)));
    const nodes = yield* allOf(
      groups
        .flat()
        .flatMap(({ references }) => references)
        .map((handle) => handle.resolve.gen()),
    );
    return nodes
      .filter((node) => node !== undefined && node.getSourceFile().path === source.path && (node.pos >= statement.end || node.end <= statement.pos))
      .sort((a, b) => (a?.pos ?? 0) - (b?.pos ?? 0))[0];
  }

  // TypeScript's unused-code diagnostics on the product files against the graph's dead units and private members.
  control(analysis: Analysis): readonly ControlRow[] {
    const { facts } = this.#graph;
    const product = this.#graph.files.filter((file) => productReader(file) && this.#world.has(file)).map((file) => this.#absolute(file));
    const { program } = this.#world;
    const unused = [...program.getSuggestionDiagnostics(product), ...program.getSemanticDiagnostics(product)].filter(
      ({ reportsUnnecessary }) => reportsUnnecessary === true,
    );
    const bucketOf = new Map<GraphKey, Bucket>(
      BUCKETS.flatMap((bucket) => analysis[bucket].flatMap(({ key }) => (key === null ? [] : [[key, bucket] as const]))),
    );
    const graphDead = this.#graphDead(analysis);
    const rows = unused.map((diagnostic) => this.#tsRow(diagnostic, graphDead, bucketOf));
    const agreed = new Set(rows.flatMap(({ row, key }) => (row.side === "agree" && key !== undefined ? [key] : [])));
    const graphOnly = [...graphDead].flatMap(([key, bucket]): ControlRow[] => {
      const info = facts.decls.get(key);
      return agreed.has(key) || info === undefined
        ? []
        : [{ side: "graph-only", at: `${info.file}:${String(info.line)}`, name: info.name, code: null, graph: bucket }];
    });
    return [...rows.map(({ row }) => row), ...graphOnly];
  }

  // Where the graph stands on the declaration one unused-code diagnostic names.
  #tsRow(
    diagnostic: Diagnostic,
    graphDead: ReadonlyMap<DeclKey, Bucket>,
    bucketOf: ReadonlyMap<GraphKey, Bucket>,
  ): { readonly row: ControlRow; readonly key: DeclKey | undefined } {
    const { facts } = this.#graph;
    const file = this.#relative(diagnostic);
    const source = this.#world.source(file);
    const declaration = source === undefined ? undefined : declarationAt(source, diagnostic);
    this.#resolver ??= new Resolver(this.#world);
    const key = declaration === undefined ? undefined : this.#resolver.keyOf(declaration);
    const base = {
      at: `${file}:${String(this.#line(file, diagnostic.pos, diagnostic))}`,
      name: source?.text.slice(diagnostic.pos, diagnostic.end) ?? "",
      code: diagnostic.code,
    };
    if (key !== undefined && graphDead.has(key)) {
      return { row: { ...base, side: "agree", graph: graphDead.get(key) ?? "" }, key };
    }
    const info = key === undefined ? undefined : facts.decls.get(key);
    if (declaration !== undefined && info !== undefined && judged(declaration, info.top)) {
      return { row: { ...base, side: "ts-only", graph: (key === undefined ? undefined : bucketOf.get(key)) ?? "live" }, key };
    }
    return { row: { ...base, side: "graph-unjudged", graph: SyntaxKind[declaration?.kind ?? SyntaxKind.Unknown] }, key };
  }

  // The graph's dead declarations TypeScript can see as unused: a dead unit no export publishes, and a private class
  // member the member buckets hold.
  #graphDead(analysis: Analysis): ReadonlyMap<DeclKey, Bucket> {
    const out = new Map<DeclKey, Bucket>();
    for (const bucket of ["dead", ...MEMBER_BUCKETS] as const) {
      for (const { key } of analysis[bucket]) {
        const node = key !== null && isDeclKey(key) ? this.nodeOf(key) : undefined;
        if (key !== null && isDeclKey(key) && node !== undefined && (bucket === "dead" ? !exported(node as Declaration) : isPrivateMember(node))) {
          out.set(key, bucket);
        }
      }
    }
    return out;
  }

  /** A finding's trial when a missing declaration or a product read find-references names decides it, else the
   *  candidate its declaring file's group deletes. */
  decide(
    { bucket, finding }: { readonly bucket: TrialBucket; readonly finding: Finding },
    { occurrences, reads }: Pick<FindingReferences, "occurrences" | "reads">,
    tsUnused: boolean,
  ): { readonly trial: Trial } | { readonly candidate: Candidate } {
    const { key } = finding;
    const node = key !== null && isDeclKey(key) ? this.nodeOf(key) : undefined;
    if (key === null || !isDeclKey(key) || node === undefined) {
      return { trial: unresolvedTrial({ bucket, finding, tsUnused }, "no declaration at the finding's span") };
    }
    // An import or export that names the candidate binds it; the delete removes or rewrites that site, so only a use reads.
    const used = reads.filter((read) => moduleSite(read) === undefined && !this.#columnCopy(read));
    if (used.length > 0) {
      return {
        trial: {
          ...unresolvedTrial({ bucket, finding, tsUnused }, ""),
          verdict: "refuted-references",
          references: used.map((read) => siteOf(this.#world, read)),
          note: null,
        },
      };
    }
    const edits = this.edits(key, node, isTopLevel(node) ? exportSitesOf(occurrences) : []);
    return { candidate: { bucket, finding, key, edits, occurrences, tsUnused } };
  }

  /** The per-file groups packed into shared snapshots, first fit in order, each holding at most GROUP_CANDIDATES. Two
   *  file groups share a snapshot only when neither edits a file the other checks: a delete that removes or rewrites
   *  text where another candidate's reader sits would hide that reader, so a shared snapshot decides each candidate
   *  exactly as its own file's snapshot would. */
  pack(groups: readonly (readonly Candidate[])[]): readonly Pack[] {
    const packs: { items: Candidate[]; edited: Set<string>; checked: Set<string> }[] = [];
    for (const items of groups) {
      const edited = [...mergeEdits(items.map((item) => item.edits)).keys()];
      const checked = this.#checkedFor(edited);
      const fits = packs.find(
        (pack) =>
          pack.items.length + items.length <= GROUP_CANDIDATES &&
          !edited.some((file) => pack.checked.has(file)) &&
          !checked.some((file) => pack.edited.has(file)),
      );
      if (fits === undefined) {
        packs.push({ items: [...items], edited: new Set(edited), checked: new Set(checked) });
      } else {
        fits.items.push(...items);
        for (const file of edited) {
          fits.edited.add(file);
        }
        for (const file of checked) {
          fits.checked.add(file);
        }
      }
    }
    return packs.map(({ items, checked }) => ({ items, checked: [...checked].sort() }));
  }

  /** Trial every group, logging progress before and after each, and keeping each trial in the ledger as its group lands. */
  tryGroups(
    groups: readonly Pack[],
    run: { readonly total: number; readonly ledger: TrialLedger | undefined },
    log: (line: string) => void,
  ): ReadonlyMap<Finding, Trial> {
    const tried = new Map<Finding, Trial>();
    const started = performance.now();
    let done = 0;
    for (const [at, { items, checked }] of groups.entries()) {
      log(`${TRIAL_GROUP} ${String(at + 1)}/${String(groups.length)} starting: ${String(items.length)} candidates, first ${items[0]?.finding.label ?? ""}`);
      const outcome = this.group(items, checked);
      for (const [x, item] of items.entries()) {
        const trial = outcome[x];
        if (trial !== undefined) {
          tried.set(item.finding, trial);
          run.ledger?.record(item.bucket, item.key, trial);
        }
      }
      done += items.length;
      const minutes = (performance.now() - started) / MS_PER_MINUTE;
      log(
        `${TRIAL_GROUP}s ${String(at + 1)}/${String(groups.length)} candidates ${String(done)}/${String(run.total)} snapshots ${String(this.#snapshots)} ${this.#takeSeen()} ${(done / Math.max(minutes, MIN_MINUTES)).toFixed(1)}/min`,
      );
    }
    return tried;
  }

  /** The world the session trials over. */
  get world(): NativeWorld {
    return this.#world;
  }

  /** For each member candidate, the declarations that make its delete undecidable (BLIND_SHAPES): another declaration
   *  of its name that a product read of the search resolves to, whose type the candidate's holder is assignable to with
   *  the name optional there, or is assignable from. A candidate with none is absent from the result. */
  blindReads(
    search: LiteralSearch,
    entries: readonly { readonly trial: Trial; readonly key: DeclKey; readonly word: string }[],
  ): ReadonlyMap<Trial, readonly BlindRead[]> {
    const world = this.#world;
    const own = entries.flatMap((entry) => {
      const node = this.nodeOf(entry.key);
      const name = node === undefined ? undefined : declarationNameOf(node);
      const holder = node === undefined ? undefined : holderOf(node);
      return name === undefined || holder === undefined ? [] : [{ ...entry, name, holder }];
    });
    const ownKeys = world.symbolsAt(own.map(({ name }) => name)).map((symbol) => new Set(symbol === undefined ? [] : declarationKeys(symbol)));
    const twins = twinMembers(
      world,
      own.map(({ word }, at) => otherReadSites(world, search, word, ownKeys[at] ?? new Set())),
      ownKeys,
    );
    const types = world.typesAt([...own.map(({ holder }) => holder), ...twins.flatMap((list) => list.map(({ holder }) => holder))]);
    const pairs = own.flatMap((entry, at) => (twins[at] ?? []).map((twin) => ({ entry, twin, at })));
    const fits = world.batch(
      pairs.flatMap(({ at }, x) => {
        const mine = types[at];
        const theirs = types[own.length + x];
        return mine === undefined || theirs === undefined
          ? []
          : [world.checker.isTypeAssignableTo.gen(mine, theirs), world.checker.isTypeAssignableTo.gen(theirs, mine)];
      }),
    );
    const found = new Map<Trial, BlindRead[]>();
    let answered = 0;
    for (const [x, { entry, twin, at }] of pairs.entries()) {
      if (types[at] === undefined || types[own.length + x] === undefined) {
        continue;
      }
      const [into = false, from = false] = [fits[answered++], fits[answered++]];
      const place = siteOf(world, twin.node);
      const shapes: BlindShape[] = [
        ...(into && isOptionalMember(twin.node) ? (["optional-slot"] as const) : []),
        ...(from ? (["redeclared-member"] as const) : []),
      ];
      const list = found.get(entry.trial) ?? [];
      found.set(entry.trial, [
        ...list,
        ...shapes.filter((shape) => !list.some((read) => read.shape === shape && read.at === place)).map((shape) => ({ shape, at: place })),
      ]);
    }
    return new Map([...found].filter(([, reads]) => reads.length > 0));
  }
  /** The copies a candidate deletes with: its zod twin keys, every flow slot its value fills, at any depth, that is a
   *  member finding too, and each checked schema key whose members are all findings, with those members: a union
   *  member's key in every arm and the schema's arm keys that check it. A copy brings its own twin keys, as a member's
   *  own does. Each copy requires the member, so a delete that leaves one only breaks the copy's type. */
  coupled(key: DeclKey): readonly DeclKey[] {
    const out = new Set<DeclKey>();
    const pending = [key];
    const take = (copy: DeclKey): void => {
      if (copy !== key && !out.has(copy)) {
        out.add(copy);
        pending.push(copy);
      }
    };
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      for (const twin of this.#twinKeys.get(at) ?? []) {
        take(twin);
      }
      for (const slot of this.#findingSlots.get(at) ?? []) {
        take(slot);
      }
      for (const schema of this.#checksOf.get(at) ?? []) {
        const members = this.#checked.get(schema) ?? [];
        if (members.every((member) => this.#findings.has(member))) {
          take(schema);
          members.forEach(take);
        }
      }
    }
    return [...out];
  }

  /** The declaration a key names, in the world's parse. */
  nodeOf(key: DeclKey): Node | undefined {
    return this.#nodes.getOrInsertComputed(key, () => {
      const parts = declKeyParts(key);
      const source = this.#world.source(parts.file);
      return source === undefined ? undefined : nodeAt(source, parts);
    });
  }
}

function verdictOf(errors: readonly TrialError[]): TrialVerdict {
  if (errors.length === 0) {
    return "compile-clean";
  }
  const reads = errors.filter(({ kind }) => kind === "read");
  if (reads.length === 0) {
    return "named-only";
  }
  return reads.some(({ product }) => product) ? "refuted" : "refuted-test-only";
}

const isClassMember = (node: Node): boolean => isClassDeclaration(node.parent) || isClassExpression(node.parent);

function isPrivateMember(node: Node): boolean {
  const name = declarationNameOf(node);
  return (
    isClassMember(node) && ((name !== undefined && isPrivateIdentifier(name)) || hasFlag(getCombinedModifierFlags(node as Declaration), ModifierFlags.Private))
  );
}

// A declaration the graph puts in a bucket or keeps live: a top-level unit, or a member its holder lists.
const judged = (node: Node, top: boolean): boolean =>
  top ||
  isClassMember(node) ||
  isInterfaceDeclaration(node.parent) ||
  isTypeLiteralNode(node.parent) ||
  isObjectLiteralExpression(node.parent) ||
  isEnumDeclaration(node.parent);

// The declaration a diagnostic's span covers: the node with that span, or the declaration it names.
function declarationAt(source: SourceFile, diagnostic: Diagnostic): Node | undefined {
  let found: Node | undefined;
  const visit = (node: Node): boolean => {
    if (node.pos > diagnostic.pos || node.end < diagnostic.end) {
      return false;
    }
    if (node.getStart(source) === diagnostic.pos && node.end === diagnostic.end) {
      found = node;
    }
    return true;
  };
  walkNodes(childrenOf(source), visit);
  const { parent } = found ?? {};
  const named = parent === undefined || found === undefined ? undefined : declarationNameOf(parent);
  return named !== undefined && found !== undefined && sameSpan(named, found) ? parent : found;
}

// A compile clean only says the compiler needs no site of the name: a string key, a JSON or fixture key or a plugin
// reading the member by name can still be one. Each compile-clean candidate's name is searched over the tracked tree, its
// own sites (the occurrences find-references gave) left out as the fields literal stage leaves them out, and a hit
// that can be a read makes it compile-clean-literal. The same search finds the reads of a member's name that sit on another
// type's declaration of it (blindReads), for a member candidate that compiled clean or stayed named-only.
function literalPass(root: string, trials: Trials, compiled: readonly Compiled[]): { readonly trials: readonly Trial[]; readonly files: number | null } {
  const { world } = trials;
  const searchable = compiled.flatMap(({ trial, references, bucket, key }) => {
    const clean = trial.verdict === "compile-clean";
    const member = MEMBER_BUCKETS.some((memberBucket) => memberBucket === bucket) && key !== null && isDeclKey(key);
    return references?.name !== undefined && (clean || (member && trial.verdict === "named-only"))
      ? [{ trial, name: references.name, occurrences: references.occurrences, clean, key: member ? key : null }]
      : [];
  });
  const words = world.batch(searchable.map(({ name }) => searchedWord(world, name)));
  const named = searchable.flatMap((entry, at) => {
    const word = words[at];
    return word === undefined || word === null ? [] : [{ ...entry, word }];
  });
  const asked = named.filter(({ word }) => isLiteralName(word));
  const unsearchable = new Map(named.filter(({ clean, word }) => clean && !isLiteralName(word)).map(({ trial, word }) => [trial, word]));
  const search =
    asked.length === 0
      ? null
      : searchLiterals(
          root,
          world,
          asked.map(({ word }) => word),
        );
  const cleanAsked = asked.filter(({ clean }) => clean);
  const found =
    search === null
      ? []
      : rowsEvidence(
          search,
          world,
          cleanAsked.map(({ word, name, occurrences }) => ({
            member: word,
            known: [name, ...occurrences].map((node) => ownSiteKey(node.getSourceFile(), world.fileOfSource(node.getSourceFile()), node.pos)),
            neverWritten: false,
          })),
        );
  const evidence = new Map(cleanAsked.flatMap(({ trial }, at) => (found[at] === undefined ? [] : [[trial, found[at]] as const])));
  const blind =
    search === null
      ? new Map<Trial, readonly BlindRead[]>()
      : trials.blindReads(
          search,
          asked.flatMap(({ trial, key, word }) => (key === null ? [] : [{ trial, key, word }])),
        );
  const annotated = compiled.map(({ trial }) => {
    const word = unsearchable.get(trial);
    if (word !== undefined) {
      return { ...trial, note: `${JSON.stringify(word)} spans lines, so no literal search could look for a read by name` };
    }
    const literal = evidence.get(trial);
    if (literal === undefined || !literal.saved) {
      return trial;
    }
    // A saving hit outside the product annotates: the row keeps the compile's compile-clean and lists the hits.
    return { ...trial, verdict: literal.productRead ? ("compile-clean-literal" as const) : trial.verdict, literal: literal.hits };
  });
  const settled = annotated.map((trial, at) => {
    const reads = blind.get(compiled[at]?.trial ?? trial) ?? [];
    return reads.length === 0 || (trial.verdict !== "compile-clean" && trial.verdict !== "named-only")
      ? trial
      : { ...trial, verdict: "blind" as const, blind: reads };
  });
  return { trials: settled, files: search?.files ?? (asked.length === 0 ? 0 : null) };
}

// Each phase's wall time and the compiler requests sent inside it; phases nest only where none is timed twice.
class Phases {
  readonly #world: NativeWorld;
  readonly #costs = new Map<TrialPhase, PhaseCost>();

  constructor(world: NativeWorld) {
    this.#world = world;
  }

  time<R>(phase: TrialPhase, work: () => R): R {
    const before = this.#world.timing();
    const began = performance.now();
    try {
      return work();
    } finally {
      const after = this.#world.timing();
      const so = this.#costs.get(phase) ?? NO_COST;
      this.#costs.set(phase, {
        ms: so.ms + performance.now() - began,
        requests: so.requests + after.requestCount - before.requestCount,
        serverMs: so.serverMs + after.serverTimeMs - before.serverTimeMs,
        roundTripMs: so.roundTripMs + after.roundTripMs - before.roundTripMs,
      });
    }
  }

  report(): Readonly<Record<TrialPhase, PhaseCost>> {
    const cost = (phase: TrialPhase): PhaseCost => this.#costs.get(phase) ?? NO_COST;
    return {
      references: cost("references"),
      unused: cost("unused"),
      snapshot: cost("snapshot"),
      diagnostics: cost("diagnostics"),
      attribution: cost("attribution"),
      literal: cost("literal"),
    } satisfies Record<TrialPhase, PhaseCost>;
  }
}

const NO_COST: PhaseCost = { ms: 0, requests: 0, serverMs: 0, roundTripMs: 0 };

// The export specifiers and default exports among a declaration's find-references occurrences.
const exportSitesOf = (occurrences: readonly Node[]): readonly Node[] =>
  occurrences.flatMap(({ parent }) => (isExportSpecifier(parent) || isExportAssignment(parent) ? [parent] : []));

// A `file:line` for a node of the world's parse.
const siteOf = (world: NativeWorld, node: Node): string =>
  `${world.fileOfSource(node.getSourceFile())}:${String(editorLineOf(node.getSourceFile(), node.getStart(node.getSourceFile())))}`;

// Run the delete trial over every finding of the named buckets, or an even sample of `limit` of them, then the
// unused-diagnostics control when `control` asks; `verdicts` keeps only the member findings the judge sorted to one of
// them (the sort needs a graph built with member sites); `ledger` keeps each trial as its group lands and supplies the
// ones an earlier run kept.
function runTrials(
  graph: Graph,
  world: NativeWorld,
  run: {
    readonly root: string;
    readonly analysis: Analysis;
    readonly buckets: readonly TrialBucket[];
    readonly limit: number | null;
    /** Only the member findings the judge sorted to one of these; every finding when empty. */
    readonly verdicts?: readonly Verdict[];
    /** Keeps each trial as its group lands, and supplies the ones an earlier run of the same tree kept, which are not tried again. */
    readonly ledger?: TrialLedger;
    /** Run the unused-diagnostics control: a whole-product diagnostics pass that cross-checks the graph, never a verdict. */
    readonly control?: boolean;
  },
  log: (line: string) => void,
): TrialReport {
  const phases = new Phases(world);
  const trials = new Trials(graph, world, run, phases);
  const verdicts = run.verdicts ?? [];
  const sorted = verdicts.length === 0 ? null : verdictsByDecl(graph, judgeMembers({ root: run.root, graph, analysis: run.analysis, world }, NO_RULINGS));
  const wanted = ({ key }: Finding): boolean => {
    const verdict = key !== null && isDeclKey(key) ? sorted?.get(key) : undefined;
    return sorted === null || (verdict !== undefined && verdicts.includes(verdict));
  };
  const all = [...new Set(run.buckets)].flatMap((bucket) => run.analysis[bucket].filter(wanted).map((finding) => ({ bucket, finding })));
  const picked = evenSample(all, run.limit);
  const found = phases.time("references", () =>
    referencesOf(
      world,
      picked.map(({ finding }) => finding),
    ),
  );
  const tsUnused = phases.time("unused", () => trials.tsUnused(found.map(({ name }) => name)));
  const decided = new Map<Finding, Trial>();
  const groups = new Map<string, Candidate[]>();
  let resumed = 0;
  for (const [at, pick] of picked.entries()) {
    const outcome = trials.decide(pick, found[at] ?? { occurrences: [], reads: [] }, tsUnused[at] ?? false);
    if ("trial" in outcome) {
      decided.set(pick.finding, outcome.trial);
    } else {
      const kept = run.ledger?.recorded(pick.bucket, outcome.candidate.key);
      if (kept === undefined) {
        const { file } = declKeyParts(outcome.candidate.key);
        groups.getOrInsert(file, []).push(outcome.candidate);
      } else {
        decided.set(pick.finding, kept);
        resumed += 1;
      }
    }
  }
  if (resumed > 0) {
    log(`resumed ${String(resumed)} trials an earlier run of this tree kept`);
  }
  const tried = trials.tryGroups(trials.pack([...groups.values()]), { total: picked.length, ledger: run.ledger }, log);
  const compiled = picked.flatMap(({ bucket, finding }, at): Compiled[] => {
    const trial = decided.get(finding) ?? tried.get(finding);
    return trial === undefined ? [] : [{ trial, references: found[at], bucket, key: finding.key }];
  });
  const literal = phases.time("literal", () => literalPass(run.root, trials, compiled));
  return {
    proves: TRIAL_PROVES,
    literalFiles: literal.files,
    trials: literal.trials,
    control: run.control === true ? trials.control(run.analysis) : [],
    reach: trials.reach,
    phases: phases.report(),
  };
}

/** Build and analyse the graph, then delete each finding of the named buckets in a throwaway snapshot, and with
 *  `control` run the unused-diagnostics control (../questions/trial.ts); `limit` takes an even sample of the findings instead of
 *  all of them, `verdicts` keeps only the member findings the judge sorted to one of them (the build then keeps member
 *  sites, which the sort reads) and `ledger` keeps each trial as it lands and skips the ones an earlier run kept. */
export function trialGraph(
  root: string,
  ask: {
    readonly buckets: readonly TrialBucket[];
    readonly limit: number | null;
    readonly verdicts?: readonly Verdict[];
    readonly ledger?: TrialLedger;
    /** Run the unused-diagnostics control beside the trials. */
    readonly control?: boolean;
  },
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
): Promise<WithSession<TrialReport>> {
  const verdicts = ask.verdicts ?? [];
  return session(root, log, { options, ...(verdicts.length === 0 ? NO_SITES : MEMBER_SITES), hooks: DOM_BUILD }, (work) => {
    const analysis = work.time("analyse", () => analyse(work.graph));
    return runTrials(
      work.graph,
      work.world(),
      {
        root,
        analysis,
        buckets: ask.buckets,
        limit: ask.limit,
        verdicts,
        control: ask.control === true,
        ...(ask.ledger === undefined ? {} : { ledger: ask.ledger }),
      },
      log,
    );
  });
}
