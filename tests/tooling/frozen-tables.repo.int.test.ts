// A table whose file declares it frozen keeps the content its digest pins. A file declares one with a comment line
// `FROZEN[<constant>]: <why>`, and only a declared constant is hashed: content that is meant to change carries no marker.
// The digest covers the constant's initializer as tokens, so a comment or a reformat moves nothing and a changed value does. A moved table fails with its name and its reason; a marker with no pinned digest, and a pinned digest
// with no marker, fail too, so the pins and the declarations stay one set.
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import type { Source } from "./doc/_sources.ts";
import { readFromRepo, SCRIPT_KINDS, scriptComments, trackedFiles } from "./doc/_sources.ts";

const SCANNED_ROOT = "packages/";
const MARKER_OPENING = "FROZEN[";
const MARKER = /FROZEN\[([A-Za-z_$][\w$]*)\]:[ \t]*(.+)/gu;
const LEGACY_FEATURES = "packages/server/src/primitives/embedding-generation/legacy-features.ts";

/** Each frozen table's pinned digest, keyed `<file>#<constant>`. A pin changes only with an owner's ruling that the stored
 *  data it protects is migrated. */
const PINNED: Readonly<Record<string, string>> = {
  [`${LEGACY_FEATURES}#NARROWING_BUILD_FEATURES`]: "f7e15fe504b018678679532b4f51dc4d1d5888b940ed7a02fa6e2d53ae8a698b",
  [`${LEGACY_FEATURES}#RELEASE_0_7_1_FEATURES`]: "977bf2f03f73072b5ef6e09f4cb9f357c216a599e0e91d73bad4162e7e9dd5f1",
};

interface FrozenTable {
  readonly key: string;
  readonly why: string;
  /** `null` when the file declares no top-level constant of the marked name. */
  readonly digest: string | null;
}

const CLOSERS: ReadonlySet<string> = new Set(["}", "]", ")"]);

// An initializer's tokens with the layout taken out: no comment or whitespace, a string spelled one way whatever its
// quotes, and no trailing comma, so only a changed key, value or order changes the text.
function canonicalText(text: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  const tokens: string[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const literal = kind === ts.SyntaxKind.StringLiteral || kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral;
    tokens.push(literal ? JSON.stringify(scanner.getTokenValue()) : scanner.getTokenText());
  }
  return tokens.filter((token, index) => !(token === "," && CLOSERS.has(tokens[index + 1] ?? ""))).join(" ");
}

// The marked top-level constant's initializer, hashed in its canonical text.
function digestOf(file: ts.SourceFile, name: string): string | null {
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      const declared = statement.declarationList.declarations.find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
      if (declared?.initializer !== undefined) {
        return createHash("sha256")
          .update(canonicalText(declared.initializer.getText(file)))
          .digest("hex");
      }
    }
  }
  return null;
}

/** Every table a source's comments declare frozen, with its reason and digest. */
function frozenTables(sources: readonly Source[]): FrozenTable[] {
  return sources.flatMap((source) => {
    const kind = SCRIPT_KINDS[extname(source.path)] ?? ts.ScriptKind.TS;
    const file = ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true, kind);
    return scriptComments(source, kind).flatMap((comment) =>
      [...comment.text.matchAll(MARKER)].map(([, name = "", why = ""]) => ({ key: `${source.path}#${name}`, why: why.trim(), digest: digestOf(file, name) })),
    );
  });
}

/** What breaks the frozen set: a moved table, a marker that names no table, a declared table with no pin, a pin with no declaration. */
function frozenFindings(tables: readonly FrozenTable[], pinned: Readonly<Record<string, string>>): string[] {
  const declared = new Set(tables.map((table) => table.key));
  return [
    ...tables.flatMap(({ key, why, digest }) => {
      const pin = pinned[key];
      if (digest === null) {
        return [`${key} is declared frozen, but its file declares no top-level constant of that name`];
      }
      if (pin === undefined) {
        return [`${key} is declared frozen but has no pinned digest; its content hashes ${digest}`];
      }
      return pin === digest ? [] : [`${key} is frozen (${why}), and its content moved: it hashes ${digest}, pinned ${pin}`];
    }),
    ...Object.keys(pinned)
      .filter((key) => !declared.has(key))
      .map((key) => `${key} has a pinned digest but no FROZEN marker declares it`),
  ];
}

test("every table the tree declares frozen holds the content its digest pins", () => {
  const sources = [...trackedFiles().paths]
    .filter((path) => path.startsWith(SCANNED_ROOT) && SCRIPT_KINDS[extname(path)] !== undefined)
    .map((path) => ({ path, text: readFromRepo(path) }))
    .filter((source) => source.text.includes(MARKER_OPENING));
  const tables = frozenTables(sources);
  // A reader that found no marker would pass every table: the known declaration is read.
  expect(tables.map((table) => table.key)).toContain(`${LEGACY_FEATURES}#NARROWING_BUILD_FEATURES`);
  expect(frozenFindings(tables, PINNED)).toStrictEqual([]);
});

const PLANTED_PATH = "packages/x/src/legacy.ts";
const planted = (table: string): Source => ({
  path: PLANTED_PATH,
  text: ["// FROZEN[MINTED]: stored hashes read these exact values.", `export const MINTED = ${table};`, "export const LIVE = { grows: true };", ""].join("\n"),
});

test("an edited frozen table fails naming the table and why it is frozen, a reformat or a comment does not, and an undeclared table is never hashed", () => {
  const [minted] = frozenTables([planted('{ google: { effort: "none" } }')]);
  const pins = { [`${PLANTED_PATH}#MINTED`]: minted?.digest ?? "" };
  expect(frozenTables([planted('{ google: { effort: "none" } }')]).map((table) => table.key)).toStrictEqual([`${PLANTED_PATH}#MINTED`]);
  expect(frozenFindings(frozenTables([planted('{\n  google: {\n    // the mint\n    effort: "none",\n  },\n}')]), pins)).toStrictEqual([]);
  const edited = frozenTables([planted('{ google: { effort: "none", verbosityField: false } }')]);
  expect(frozenFindings(edited, pins)).toStrictEqual([
    `${PLANTED_PATH}#MINTED is frozen (stored hashes read these exact values.), and its content moved: it hashes ${edited[0]?.digest ?? ""}, pinned ${minted?.digest ?? ""}`,
  ]);
});

test("a marker naming no table, a declared table with no pin and a pin with no marker each fail", () => {
  const source: Source = {
    path: PLANTED_PATH,
    text: "// FROZEN[GONE]: kept for an old reader.\n// FROZEN[MINTED]: stored hashes.\nexport const MINTED = 1;\n",
  };
  const tables = frozenTables([source]);
  expect(frozenFindings(tables, { [`${PLANTED_PATH}#STALE`]: "abc" })).toStrictEqual([
    `${PLANTED_PATH}#GONE is declared frozen, but its file declares no top-level constant of that name`,
    `${PLANTED_PATH}#MINTED is declared frozen but has no pinned digest; its content hashes ${tables[1]?.digest ?? ""}`,
    `${PLANTED_PATH}#STALE has a pinned digest but no FROZEN marker declares it`,
  ]);
});
