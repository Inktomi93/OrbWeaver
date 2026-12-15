// Checks every `export * from` under packages/*/src with the TypeScript checker and writes the named-reexport plan.
// Run from the repository root (or pass --root): `node tooling/src/codemods/named-reexports/scripts/plan.ts --out=...`.

import { dirname, join, relative, resolve, sep } from "path";
import ts from "typescript";
import type { NamedReexportPlan, PlannedDoor, PlannedName, PlannedStar } from "./plan-file.ts";

interface CliOptions {
  readonly root: string;
  readonly out: string;
}

interface PackageSources {
  readonly pkg: string;
  readonly files: readonly string[];
  readonly doors: readonly string[];
}

const DEFAULT_OUT = "codemod-named-reexports.json";
const TYPESCRIPT_EXTENSIONS = [".ts", ".tsx"] as const;
const DEFAULT_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2025,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  allowImportingTsExtensions: true,
  noEmit: true,
  skipLibCheck: true,
  jsx: ts.JsxEmit.Preserve,
};

function parseArgs(argv: readonly string[]): CliOptions {
  let root = ts.sys.getCurrentDirectory();
  let out = DEFAULT_OUT;
  for (const arg of argv) {
    if (arg.startsWith("--root=")) {
      root = arg.slice("--root=".length);
    } else if (arg.startsWith("--out=")) {
      out = arg.slice("--out=".length);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { root: resolve(root), out: resolve(out) };
}

function sourceFiles(dir: string): readonly string[] {
  return ts.sys.readDirectory(dir, [...TYPESCRIPT_EXTENSIONS], undefined, undefined).sort();
}

function isBareExportStar(statement: ts.Statement): statement is ts.ExportDeclaration {
  return (
    ts.isExportDeclaration(statement) &&
    statement.exportClause === undefined &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteralLike(statement.moduleSpecifier)
  );
}

function parseSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function hasStar(file: string, text: string): boolean {
  return parseSource(file, text).statements.some(isBareExportStar);
}

function packageSources(root: string): readonly PackageSources[] {
  const packages = join(root, "packages");
  if (!ts.sys.directoryExists(packages)) {
    return [];
  }
  const found: PackageSources[] = [];
  for (const pkg of ts.sys.getDirectories(packages).sort()) {
    const src = join(packages, pkg, "src");
    if (!ts.sys.directoryExists(src)) {
      continue;
    }
    const files = sourceFiles(src);
    const doors = files.filter((file) => hasStar(file, ts.sys.readFile(file) ?? ""));
    if (doors.length > 0) {
      found.push({ pkg, files, doors });
    }
  }
  return found;
}

function programFor(root: string, pkg: PackageSources): ts.Program {
  const configPath = join(root, "packages", pkg.pkg, "tsconfig.json");
  if (ts.sys.fileExists(configPath)) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (config.error !== undefined) {
      throw new Error(`${configPath}: ${ts.flattenDiagnosticMessageText(config.error.messageText, " ")}`);
    }
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath), undefined, configPath);
    return ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  }
  return ts.createProgram({ rootNames: pkg.files, options: DEFAULT_OPTIONS });
}

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript compiler flags are a compiler-owned bitfield.
const hasFlag = (flags: ts.SymbolFlags, flag: ts.SymbolFlags): boolean => (flags & flag) !== 0;

interface CheckContext {
  readonly checker: ts.TypeChecker;
  readonly memo: Map<string, readonly PlannedName[]>;
  readonly stack: Set<string>;
}

function isTypeOnlyExport(checker: ts.TypeChecker, symbol: ts.Symbol): boolean {
  const declarations = symbol.declarations ?? [];
  if (declarations.some((declaration) => ts.isPartOfTypeOnlyImportOrExportDeclaration(declaration))) {
    return true;
  }
  const target = !hasFlag(symbol.flags, ts.SymbolFlags.Alias) ? symbol : checker.getAliasedSymbol(symbol);
  if (hasFlag(target.flags, ts.SymbolFlags.Value)) {
    return false;
  }
  return !hasFlag(symbol.flags, ts.SymbolFlags.Value);
}

function targetSourceOf(target: ts.Symbol | undefined): ts.SourceFile | undefined {
  return target?.declarations?.find(ts.isSourceFile);
}

function targetSymbols(checker: ts.TypeChecker, specifier: ts.StringLiteralLike, where: string): ts.Symbol {
  const symbol = checker.getSymbolAtLocation(specifier);
  if (symbol === undefined) {
    throw new Error(`${where}: unresolved module ${JSON.stringify(specifier.text)}`);
  }
  return symbol;
}

function exportNamesOf(checker: ts.TypeChecker, symbol: ts.Symbol): readonly PlannedName[] {
  return checker
    .getExportsOfModule(symbol)
    .filter((exported) => exported.getName() !== "default" && exported.getName() !== "export=")
    .map((exported) => ({ name: exported.getName(), typeOnly: isTypeOnlyExport(checker, exported) }));
}

function orderedExportsOf(context: CheckContext, source: ts.SourceFile): readonly PlannedName[] {
  const { checker, memo, stack } = context;
  const cached = memo.get(source.fileName);
  if (cached !== undefined) {
    return cached;
  }
  if (stack.has(source.fileName)) {
    throw new Error(`${source.fileName}: export * cycle`);
  }
  stack.add(source.fileName);
  const module = checker.getSymbolAtLocation(source);
  if (module === undefined) {
    stack.delete(source.fileName);
    return [];
  }
  const exported = checker.getExportsOfModule(module).filter((symbol) => symbol.getName() !== "default" && symbol.getName() !== "export=");
  const order = new Map<string, [number, number] | null>();
  const typeOnly = new Map<string, boolean>();
  for (const symbol of exported) {
    const name = symbol.getName();
    const positions = (symbol.declarations ?? [])
      .filter((declaration) => declaration.getSourceFile() === source)
      .map((declaration) => declaration.getStart(source));
    order.set(name, positions.length === 0 ? null : [Math.min(...positions), 0]);
    typeOnly.set(name, isTypeOnlyExport(checker, symbol));
  }
  for (const statement of source.statements.filter(isBareExportStar)) {
    const symbol = targetSymbols(checker, statement.moduleSpecifier as ts.StringLiteralLike, source.fileName);
    const target = targetSourceOf(symbol);
    const targetNames = target === undefined ? exportNamesOf(checker, symbol) : orderedExportsOf(context, target);
    for (const [index, entry] of targetNames.entries()) {
      if (order.get(entry.name) === null) {
        order.set(entry.name, [statement.getStart(source), index]);
      }
      typeOnly.getOrInsert(entry.name, entry.typeOnly);
    }
  }
  const names = [...order.entries()]
    .map(([name, position]) => ({ name, typeOnly: typeOnly.get(name) ?? false, position: position ?? [Number.MAX_SAFE_INTEGER, 0] }))
    .sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1] || a.name.localeCompare(b.name))
    .map(({ name, typeOnly: only }) => ({ name, typeOnly: only }));
  memo.set(source.fileName, names);
  stack.delete(source.fileName);
  return names;
}

function directNamesOf(checker: ts.TypeChecker, source: ts.SourceFile, module: ts.Symbol): ReadonlySet<string> {
  const direct = new Set<string>();
  for (const symbol of checker.getExportsOfModule(module)) {
    const name = symbol.getName();
    if (name === "default" || name === "export=") {
      continue;
    }
    if ((symbol.declarations ?? []).some((declaration) => declaration.getSourceFile() === source)) {
      direct.add(name);
    }
  }
  return direct;
}

function starTargetNames(context: CheckContext, statement: ts.ExportDeclaration, where: string): readonly PlannedName[] {
  const specifier = statement.moduleSpecifier as ts.StringLiteralLike;
  const symbol = targetSymbols(context.checker, specifier, where);
  const target = targetSourceOf(symbol);
  if (target === undefined) {
    return exportNamesOf(context.checker, symbol);
  }
  if (target.statements.some((entry) => ts.isExportAssignment(entry) && entry.isExportEquals)) {
    throw new Error(`${where}: ${JSON.stringify(specifier.text)} uses export = and cannot be re-exported with export *`);
  }
  return orderedExportsOf(context, target);
}

function planDoor(root: string, program: ts.Program, context: CheckContext, file: string): PlannedDoor {
  const { checker } = context;
  const source = program.getSourceFile(file);
  if (source === undefined) {
    throw new Error(`${file}: not in the package program`);
  }
  const module = checker.getSymbolAtLocation(source);
  if (module === undefined) {
    throw new Error(`${file}: no module symbol`);
  }
  const direct = directNamesOf(checker, source, module);
  const stars: PlannedStar[] = [];
  const sourcesByName = new Map<string, string[]>();
  for (const statement of source.statements.filter(isBareExportStar)) {
    const specifier = statement.moduleSpecifier as ts.StringLiteralLike;
    const where = `${relative(root, file).split(sep).join("/")}:${String(source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1)}`;
    const targetNames = starTargetNames(context, statement, where);
    const planned: PlannedName[] = [];
    for (const entry of targetNames) {
      const seen = sourcesByName.get(entry.name) ?? [];
      seen.push(specifier.text);
      sourcesByName.set(entry.name, seen);
      if (!direct.has(entry.name)) {
        planned.push(entry);
      }
    }
    stars.push({ source: specifier.text, names: planned });
  }
  const collisions = [...sourcesByName.entries()].filter(([, origins]) => origins.length > 1);
  if (collisions.length > 0) {
    const door = relative(root, file).split(sep).join("/");
    const lines = collisions.map(([name, origins]) => `  ${JSON.stringify(name)} from ${origins.map((origin) => JSON.stringify(origin)).join(" and ")}`);
    throw new Error(`${door}: export * name collisions; resolve them explicitly before running the codemod:\n${lines.join("\n")}`);
  }
  return { file: relative(root, file).split(sep).join("/"), stars };
}

function buildPlan(root: string): NamedReexportPlan {
  const doors: PlannedDoor[] = [];
  for (const pkg of packageSources(root)) {
    const program = programFor(root, pkg);
    const context: CheckContext = {
      checker: program.getTypeChecker(),
      memo: new Map<string, readonly PlannedName[]>(),
      stack: new Set<string>(),
    };
    for (const file of pkg.doors) {
      doors.push(planDoor(root, program, context, file));
    }
  }
  return { doors };
}

function main(argv: readonly string[]): void {
  const options = parseArgs(argv);
  const plan = buildPlan(options.root);
  ts.sys.writeFile(options.out, `${JSON.stringify(plan, null, 2)}\n`);
  const stars = plan.doors.reduce((total, door) => total + door.stars.length, 0);
  ts.sys.write(`named-reexports plan: ${String(plan.doors.length)} doors, ${String(stars)} export * statements -> ${options.out}\n`);
}

try {
  main(ts.sys.args);
} catch (error) {
  throw error instanceof Error ? error : new Error(String(error));
}
