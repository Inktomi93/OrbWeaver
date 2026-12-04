// @subject packages/inference-next/src/index.ts
// The swap renames `@orb/inference-next` to `@orb/inference` and deletes the old package, so the new door must export
// exactly the names application code imports from `@orb/inference` today: a name the app needs and the door lacks breaks
// a specifier at the swap, and a name the door adds leaks a package internal. The required set is read from the tree's
// import declarations, values and types alike, never listed by hand.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/node";
import ts from "typescript";
import { beforeAll } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const NEXT_DOOR = join(REPO, "packages/inference-next/src/index.ts");
const OLD_DOOR_SPECIFIER = "@orb/inference";
// The two packages and their suites are the package's own side of the door; every other file is application code.
const PACKAGE_SIDE = ["packages/inference", "tests/inference"];

function applicationFiles(): ReadonlyMap<string, string> {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.ts", "*.tsx", "*.mts"], {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const found = new Map<string, string>();
  for (const file of listed.split("\0")) {
    if (file === "" || PACKAGE_SIDE.some((side) => file.startsWith(side))) {
      continue;
    }
    const text = readFileSync(join(REPO, file), "utf8");
    if (text.includes(OLD_DOOR_SPECIFIER)) {
      found.set(file, text);
    }
  }
  return found;
}

function isDoorSpecifier(node: ts.Node | undefined): boolean {
  return node !== undefined && ts.isStringLiteral(node) && node.text === OLD_DOOR_SPECIFIER;
}

const specifierName = (element: ts.ImportSpecifier | ts.ExportSpecifier): string => (element.propertyName ?? element.name).text;

/** The names one import or re-export declaration takes from the old door; undefined when it takes the whole door. */
function declarationNames(node: ts.ImportDeclaration | ts.ExportDeclaration): readonly string[] | undefined {
  if (ts.isImportDeclaration(node)) {
    const bindings = node.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamedImports(bindings) && node.importClause?.name === undefined ? bindings.elements.map(specifierName) : undefined;
  }
  return node.exportClause !== undefined && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.map(specifierName) : undefined;
}

/** The names `const { a, b } = await import(...)` takes; undefined when the import is read any other way. */
function dynamicNames(call: ts.CallExpression): readonly string[] | undefined {
  const declaration = ts.isAwaitExpression(call.parent) ? call.parent.parent : undefined;
  if (declaration === undefined || !ts.isVariableDeclaration(declaration) || !ts.isObjectBindingPattern(declaration.name)) {
    return undefined;
  }
  return declaration.name.elements.map((element) => (element.propertyName ?? element.name).getText());
}

function doorUseOf(node: ts.Node): readonly string[] | undefined | null {
  if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && isDoorSpecifier(node.moduleSpecifier)) {
    return declarationNames(node);
  }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && isDoorSpecifier(node.arguments[0])) {
    return dynamicNames(node);
  }
  return null;
}

/** The names a file takes from the old door. A use that names nothing, a namespace or an unread dynamic import, cannot
 *  be compared to an export list, so it throws instead of passing. */
function namesImportedBy(file: string, text: string): readonly string[] {
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    const used = doorUseOf(node);
    if (used === undefined) {
      throw new Error(`${file}: ${node.getText()} takes the whole door, so the names the app needs cannot be read`);
    }
    if (used !== null) {
      names.push(...used);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return names;
}

function requiredNames(sources: ReadonlyMap<string, string>): ReadonlySet<string> {
  return new Set([...sources].flatMap(([file, text]) => namesImportedBy(file, text)));
}

function doorExportNames(replacedDoor?: string): ReadonlySet<string> {
  const configPath = join(REPO, "tsconfig.node.json");
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, dirname(configPath));
  const options = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, onError, create): ts.SourceFile | undefined =>
    name === NEXT_DOOR && replacedDoor !== undefined ? ts.createSourceFile(name, replacedDoor, version, true) : read(name, version, onError, create);
  const program = ts.createProgram({ rootNames: [NEXT_DOOR], options, host });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(NEXT_DOOR);
  const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  if (module === undefined) {
    throw new Error("the new package's door did not load");
  }
  return new Set(checker.getExportsOfModule(module).map((exported) => exported.name));
}

function difference(from: ReadonlySet<string>, other: ReadonlySet<string>): readonly string[] {
  return [...from].filter((name) => !other.has(name));
}

const PLANTED_EXTRA = "DoorPlantedExtra";
const PLANTED_MISSING = "DoorPlantedMissing";
let required: ReadonlySet<string>;
let door: ReadonlySet<string>;
let plantedDoor: ReadonlySet<string>;
let plantedRequired: ReadonlySet<string>;

beforeAll(() => {
  const sources = applicationFiles();
  required = requiredNames(sources);
  door = doorExportNames();
  plantedDoor = doorExportNames(`${readFileSync(NEXT_DOOR, "utf8")}\nexport type ${PLANTED_EXTRA} = string;\n`);
  plantedRequired = requiredNames(
    new Map([...sources, ["packages/server/src/planted-door-reader.ts", `import type { ${PLANTED_MISSING} } from "${OLD_DOOR_SPECIFIER}";`]]),
  );
}, 600_000);

test("the new door exports every name the application imports from the old door, and no other", () => {
  expect(required.size, "the scan reached the application's imports").toBeGreaterThan(0);
  expect(difference(required, door), "names the swap would leave unresolved").toEqual([]);
  expect(difference(door, required), "names the door leaks past what the application uses").toEqual([]);
});

test("a name the door adds, or the application needs and the door lacks, is reported", () => {
  expect(difference(plantedDoor, required)).toEqual([PLANTED_EXTRA]);
  expect(difference(plantedRequired, door)).toEqual([PLANTED_MISSING]);
});
