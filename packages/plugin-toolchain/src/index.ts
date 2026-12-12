import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import process from "node:process";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { zipSync } from "fflate";
import ts from "typescript";
import { capabilityProblems } from "./capability-check.ts";
import type {
  PluginAuthorArtifact,
  PluginAuthorBundleResult,
  PluginAuthorCompilerObserver,
  PluginAuthorDiagnostic,
  PluginAuthorProject,
  PluginAuthorResult,
  PluginAuthorRuntime,
} from "./contract/index.ts";
import { declaredSurfaceProblems } from "./declared-surfaces.ts";
import { collectHostCalls } from "./host-calls.ts";
import { checkManifest } from "./manifest.ts";
import { isMissingFile } from "./missing-file.ts";
import { registrationProblems } from "./registration-schemas.ts";
import { PLUGIN_AUTHOR_SUPPORT } from "./support.generated.ts";
import type { SurfaceRegistrations } from "./surface-links.ts";
import { registeredSurfaces, surfaceLinkProblems } from "./surface-links.ts";

export type {
  PluginAuthorArtifact,
  PluginAuthorBundleResult,
  PluginAuthorCapabilitySupport,
  PluginAuthorCompilerObserver,
  PluginAuthorDiagnostic,
  PluginAuthorExecution,
  PluginAuthorHookSupport,
  PluginAuthorPlacementSupport,
  PluginAuthorProject,
  PluginAuthorResult,
  PluginAuthorRuntime,
  PluginAuthorRuntimeSupport,
  PluginAuthorSupport,
  PluginAuthorSupportFormat,
  PluginAuthorSupportSection,
  PluginAuthorSupportSource,
  PluginAuthorSurfaceSupport,
  PluginAuthorTierSupport,
  PluginAuthorWorld,
} from "./contract/index.ts";
export {
  PLUGIN_AUTHOR_EXECUTIONS,
  PLUGIN_AUTHOR_RUNTIMES,
  PLUGIN_AUTHOR_SUPPORT_FORMATS,
  PLUGIN_AUTHOR_SUPPORT_SECTIONS,
  PLUGIN_AUTHOR_WORLDS,
} from "./contract/index.ts";
export { PLUGIN_AUTHOR_SUPPORT } from "./support.generated.ts";
export {
  pluginAuthorSupportGuideIsCurrent,
  renderPluginAuthorSupport,
  writePluginAuthorSupportGuide,
} from "./support.ts";
export {
  createPluginAuthorSupport,
  pluginAuthorSupportDrift,
} from "./support-model.ts";

function sourceEntry(world: keyof typeof PLUGIN_AUTHOR_SUPPORT.runtimes): string {
  return PLUGIN_AUTHOR_SUPPORT.runtimes[world].sourceEntry;
}

const QUICKJS_FORBIDDEN_GLOBALS = new Set([
  "Date",
  "EventSource",
  "WebSocket",
  "Worker",
  "XMLHttpRequest",
  "clearInterval",
  "clearTimeout",
  "document",
  "fetch",
  "localStorage",
  "navigator",
  "performance",
  "process",
  "queueMicrotask",
  "require",
  "sessionStorage",
  "setInterval",
  "setTimeout",
  "window",
]);

const FRAME_FORBIDDEN_GLOBALS = new Set(["EventSource", "WebSocket", "Worker", "XMLHttpRequest", "fetch", "orb", "process", "require"]);
const FRAME_SCRIPT_MARKER = "/* @orb-frame-script */";

function sdkEntry(sdkDirectory: string, runtime: PluginAuthorRuntime): string {
  return join(sdkDirectory, `${runtime}.d.ts`);
}

function sourcePosition(source: ts.SourceFile, node: ts.Node, message: string): PluginAuthorDiagnostic {
  const point = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { file: source.fileName, line: point.line + 1, column: point.character + 1, message };
}

function isDeclarationName(node: ts.Identifier, parent: ts.Node | undefined): boolean {
  if (parent === undefined) {
    return false;
  }
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isShorthandPropertyAssignment(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node) ||
    (ts.isBindingElement(parent) && parent.name === node) ||
    (ts.isVariableDeclaration(parent) && parent.name === node) ||
    (ts.isFunctionDeclaration(parent) && parent.name === node) ||
    (ts.isParameter(parent) && parent.name === node)
  );
}

function isModuleSyntax(node: ts.Node): boolean {
  return (
    ts.isImportDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isExportDeclaration(node) ||
    ts.isExportAssignment(node) ||
    (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true) ||
    (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
  );
}

function forbiddenGlobalName(node: ts.Node, forbidden: ReadonlySet<string>): string | undefined {
  let name: string | undefined;
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "globalThis" && forbidden.has(node.name.text)) {
    name = node.name.text;
  } else if (
    ts.isElementAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "globalThis" &&
    ts.isStringLiteral(node.argumentExpression) &&
    forbidden.has(node.argumentExpression.text)
  ) {
    name = node.argumentExpression.text;
  }
  return name;
}

function isMathRandom(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Math" && node.name.text === "random";
}

function syntaxDiagnostics(source: ts.SourceFile, runtime: PluginAuthorRuntime): readonly PluginAuthorDiagnostic[] {
  const diagnostics: PluginAuthorDiagnostic[] = [];
  const forbidden = runtime === "frame" ? FRAME_FORBIDDEN_GLOBALS : QUICKJS_FORBIDDEN_GLOBALS;
  const visit = (node: ts.Node, parent?: ts.Node): void => {
    if (isModuleSyntax(node)) {
      diagnostics.push(sourcePosition(source, node, `${runtime} source must be a self-contained script; imports and exports are not available at runtime`));
    }
    if (ts.isIdentifier(node) && forbidden.has(node.text) && !isDeclarationName(node, parent)) {
      diagnostics.push(sourcePosition(source, node, `${node.text} is unavailable in the ${runtime} runtime`));
    }
    const globalName = forbiddenGlobalName(node, forbidden);
    if (globalName !== undefined) {
      diagnostics.push(sourcePosition(source, node, `${globalName} is unavailable in the ${runtime} runtime`));
    }
    if (runtime !== "frame" && isMathRandom(node)) {
      diagnostics.push(sourcePosition(source, node, "Math.random is unavailable in QuickJS guests; use the injected random seam"));
    }
    ts.forEachChild(node, (child) => visit(child, node));
  };
  visit(source);
  return diagnostics;
}

function compilerOptions(runtime: PluginAuthorRuntime): ts.CompilerOptions {
  return {
    ignoreDeprecations: "6.0",
    lib: runtime === "frame" ? ["lib.es2023.d.ts", "lib.dom.d.ts"] : ["lib.es2023.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleDetection: ts.ModuleDetectionKind.Legacy,
    newLine: ts.NewLineKind.LineFeed,
    noEmitOnError: true,
    noImplicitReturns: true,
    removeComments: false,
    skipLibCheck: false,
    strict: true,
    target: ts.ScriptTarget.ES2023,
    types: [],
    useDefineForClassFields: true,
  };
}

function formatCompilerDiagnostic(diagnostic: ts.Diagnostic, fallbackFile: string): PluginAuthorDiagnostic {
  const source = diagnostic.file;
  const point = source === undefined || diagnostic.start === undefined ? { line: 0, character: 0 } : source.getLineAndCharacterOfPosition(diagnostic.start);
  return {
    file: source?.fileName ?? fallbackFile,
    line: point.line + 1,
    column: point.character + 1,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
  };
}

function emitScript(sourceText: string, sourcePath: string, runtime: PluginAuthorRuntime): string {
  const result = ts.transpileModule(sourceText, { compilerOptions: compilerOptions(runtime), fileName: sourcePath, reportDiagnostics: false });
  return result.outputText;
}

// Where the compiler and the project reads find a plugin's files: the disk, or a file set held in memory.
interface FileSource {
  readonly readBytes: (path: string) => Promise<Uint8Array | undefined>;
  /** Point the compiler host's reads at this source. The disk source leaves the host as TypeScript built it. */
  readonly bindCompilerHost: (host: ts.CompilerHost, options: ts.CompilerOptions) => void;
}

const DISK_SOURCE: FileSource = { readBytes: readOptionalBytes, bindCompilerHost: () => undefined };

function isWithin(path: string, directory: string): boolean {
  const offset = relative(directory, path);
  return offset !== "" && !offset.startsWith("..") && !isAbsolute(offset);
}

// The in-memory source keys every file by its resolved host path, so a TypeScript path with forward slashes and a
// Windows drive finds the same entry. Only the TypeScript lib directory is read from disk; every other path is missing.
function memorySource(files: ReadonlyMap<string, Uint8Array>): FileSource {
  const byPath = new Map([...files].map(([path, bytes]) => [resolve(path), bytes]));
  const directories = new Set([...byPath.keys()].flatMap((path) => ancestors(path)));
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return {
    readBytes: (path): Promise<Uint8Array | undefined> => Promise.resolve(byPath.get(resolve(path))),
    bindCompilerHost: (host, options): void => {
      const libDirectory = resolve(dirname(ts.getDefaultLibFilePath(options)));
      const { readFile: readDisk, fileExists: existsOnDisk } = host;
      host.readFile = (path): string | undefined => {
        const absolute = resolve(path);
        if (isWithin(absolute, libDirectory)) {
          return readDisk(path);
        }
        const bytes = byPath.get(absolute);
        return bytes === undefined ? undefined : decoder.decode(bytes);
      };
      host.fileExists = (path): boolean => {
        const absolute = resolve(path);
        return isWithin(absolute, libDirectory) ? existsOnDisk(path) : byPath.has(absolute);
      };
      host.directoryExists = (path): boolean => {
        const absolute = resolve(path);
        return absolute === libDirectory || isWithin(absolute, libDirectory) || directories.has(absolute);
      };
      host.getDirectories = (): string[] => [];
      host.realpath = (path): string => path;
    },
  };
}

function ancestors(path: string): readonly string[] {
  const found: string[] = [];
  for (let current = dirname(path); current !== dirname(current); current = dirname(current)) {
    found.push(current);
  }
  return found;
}

interface CompileSourceOptions {
  readonly files: FileSource;
  readonly observer?: PluginAuthorCompilerObserver | undefined;
  readonly declaredCapabilities?: ReadonlySet<string> | undefined;
}

interface CompiledSource {
  readonly text: string;
  readonly diagnostics: readonly PluginAuthorDiagnostic[];
  /** The main script's surface registrations, for the manifest's declaration cross-check; empty for any other runtime. */
  readonly registered: SurfaceRegistrations;
}

// No registration list, and nothing open: what every runtime but main yields, and what a failed compile yields.
const NO_SURFACE_REGISTRATIONS: SurfaceRegistrations = { listed: [], open: false };

async function compileSource(
  sdkDirectory: string,
  sourcePath: string,
  runtime: PluginAuthorRuntime,
  { files, observer, declaredCapabilities }: CompileSourceOptions,
): Promise<CompiledSource> {
  const absolute = resolve(sourcePath);
  const bytes = await files.readBytes(absolute);
  if (bytes === undefined) {
    return {
      text: "",
      diagnostics: [{ file: absolute, line: 1, column: 1, message: "TypeScript did not load the authored source" }],
      registered: NO_SURFACE_REGISTRATIONS,
    };
  }
  const text = new TextDecoder().decode(bytes);
  const options = compilerOptions(runtime);
  const host = ts.createCompilerHost(options);
  files.bindCompilerHost(host, options);
  if (observer !== undefined) {
    const { readFile: readCompilerFile, fileExists: compilerFileExists, directoryExists } = host;
    host.readFile = (path): string | undefined => {
      const contents = readCompilerFile(path);
      observer.readFile(path, contents);
      return contents;
    };
    host.fileExists = (path): boolean => {
      const exists = compilerFileExists(path);
      observer.fileExists(path, exists);
      return exists;
    };
    if (directoryExists !== undefined) {
      host.directoryExists = (path): boolean => {
        const exists = directoryExists(path);
        observer.directoryExists(path, exists);
        return exists;
      };
    }
  }
  const program = ts.createProgram({ rootNames: [sdkEntry(sdkDirectory, runtime), absolute], options, host });
  const source = program.getSourceFile(absolute);
  if (source === undefined) {
    return {
      text: "",
      diagnostics: [{ file: absolute, line: 1, column: 1, message: "TypeScript did not load the authored source" }],
      registered: NO_SURFACE_REGISTRATIONS,
    };
  }
  const checker = program.getTypeChecker();
  const hostCalls = runtime === "frame" ? [] : collectHostCalls(checker, source);
  const sourceProblems = [
    ...(runtime === "main" ? [...surfaceLinkProblems(checker, hostCalls), ...registrationProblems(checker, hostCalls)] : []),
    ...(declaredCapabilities === undefined ? [] : capabilityProblems(hostCalls, declaredCapabilities)),
  ];
  const diagnostics = [
    ...syntaxDiagnostics(source, runtime),
    ...ts.getPreEmitDiagnostics(program).map((diagnostic) => formatCompilerDiagnostic(diagnostic, absolute)),
    ...sourceProblems.map(({ node, message }) => sourcePosition(source, node, message)),
  ];
  return {
    text: diagnostics.length === 0 ? emitScript(text, absolute, runtime) : "",
    diagnostics,
    registered: runtime === "main" ? registeredSurfaces(checker, hostCalls) : NO_SURFACE_REGISTRATIONS,
  };
}

function outputFor(sourcePath: string, outputDirectory: string): string {
  return join(outputDirectory, `${basename(sourcePath, ".ts")}.js`);
}

async function fileExists(files: FileSource, path: string): Promise<boolean> {
  return (await files.readBytes(path)) !== undefined;
}

async function readOptionalText(files: FileSource, path: string): Promise<string | undefined> {
  const bytes = await files.readBytes(path);
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}

async function readOptionalBytes(path: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    if (isMissingFile(error)) {
      return;
    }
    throw error;
  }
}

function templateLiteralBody(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${");
}

interface FrameCompilation {
  readonly sourceText: string | undefined;
  readonly emittedText: string | undefined;
  readonly diagnostics: readonly PluginAuthorDiagnostic[];
}

async function compileFrame(
  files: FileSource,
  sdkDirectory: string,
  sourceDirectory: string,
  observer?: PluginAuthorCompilerObserver,
): Promise<FrameCompilation> {
  const sourcePath = join(sourceDirectory, sourceEntry("frame"));
  const sourceText = await readOptionalText(files, sourcePath);
  if (sourceText === undefined) {
    return { sourceText: undefined, emittedText: undefined, diagnostics: [] };
  }
  const compiled = await compileSource(sdkDirectory, sourcePath, "frame", { files, observer });
  return {
    sourceText,
    emittedText: compiled.diagnostics.length === 0 ? compiled.text.trimEnd() : undefined,
    diagnostics: compiled.diagnostics,
  };
}

type EmbeddedFrame = { readonly text: string; readonly diagnostic?: never } | { readonly text?: never; readonly diagnostic: PluginAuthorDiagnostic };

function embedFrame(sourcePath: string, sourceText: string, emittedFrame: string): EmbeddedFrame {
  const markerCount = sourceText.split(FRAME_SCRIPT_MARKER).length - 1;
  if (markerCount !== 1) {
    return {
      diagnostic: {
        file: sourcePath,
        line: 1,
        column: 1,
        message: `frame source requires exactly one ${FRAME_SCRIPT_MARKER} marker in ${sourceEntry("main")}`,
      },
    };
  }
  return { text: emitScript(sourceText.replace(FRAME_SCRIPT_MARKER, templateLiteralBody(emittedFrame)), sourcePath, "main") };
}

interface RuntimeCompilation {
  readonly files: FileSource;
  readonly sdkDirectory: string;
  readonly sourceDirectory: string;
  readonly outputDirectory: string;
  readonly runtime: "main" | "ui";
  readonly frame: FrameCompilation;
  readonly observer?: PluginAuthorCompilerObserver;
  readonly declaredCapabilities?: ReadonlySet<string>;
}

interface RuntimeResult {
  readonly artifact?: PluginAuthorArtifact;
  readonly diagnostics: readonly PluginAuthorDiagnostic[];
  /** Empty unless the runtime compiled clean: a failed compile has no registration list worth cross-checking. */
  readonly registered: SurfaceRegistrations;
}

async function compileRuntime({
  files,
  sdkDirectory,
  sourceDirectory,
  outputDirectory,
  runtime,
  frame,
  observer,
  declaredCapabilities,
}: RuntimeCompilation): Promise<RuntimeResult> {
  const sourcePath = join(sourceDirectory, sourceEntry(runtime));
  const sourceText = await readOptionalText(files, sourcePath);
  if (sourceText === undefined) {
    return {
      diagnostics: runtime === "main" ? [{ file: sourcePath, line: 1, column: 1, message: `${sourceEntry("main")} is required` }] : [],
      registered: NO_SURFACE_REGISTRATIONS,
    };
  }
  const compiled = await compileSource(sdkDirectory, sourcePath, runtime, { files, observer, declaredCapabilities });
  if (compiled.diagnostics.length > 0) {
    return { diagnostics: compiled.diagnostics, registered: NO_SURFACE_REGISTRATIONS };
  }
  let output = compiled.text;
  if (runtime === "main" && frame.emittedText !== undefined) {
    const embedded = embedFrame(sourcePath, sourceText, frame.emittedText);
    if (embedded.diagnostic !== undefined) {
      return { diagnostics: [embedded.diagnostic], registered: NO_SURFACE_REGISTRATIONS };
    }
    output = embedded.text;
  } else if (runtime === "main" && frame.sourceText === undefined && sourceText.includes(FRAME_SCRIPT_MARKER)) {
    return {
      diagnostics: [{ file: sourcePath, line: 1, column: 1, message: `${FRAME_SCRIPT_MARKER} requires authored ${sourceEntry("frame")}` }],
      registered: NO_SURFACE_REGISTRATIONS,
    };
  }
  return {
    artifact: { runtime, outputPath: outputFor(sourcePath, outputDirectory), bytes: new TextEncoder().encode(output) },
    diagnostics: [],
    registered: compiled.registered,
  };
}

async function legacyOutputDiagnostics(files: FileSource, sourceDirectory: string): Promise<readonly PluginAuthorDiagnostic[]> {
  const mainPath = join(sourceDirectory, "main.js");
  const framePath = join(sourceDirectory, "frame.js");
  const diagnostics: PluginAuthorDiagnostic[] = [];
  if (await fileExists(files, mainPath)) {
    diagnostics.push({
      file: mainPath,
      line: 1,
      column: 1,
      message: "main.js is generated output; keep it in the configured output directory, not beside source",
    });
  }
  if (await fileExists(files, framePath)) {
    diagnostics.push({
      file: framePath,
      line: 1,
      column: 1,
      message: `frame.js is not a runtime entry; ${sourceEntry("frame")} must be embedded into main.js`,
    });
  }
  return diagnostics;
}

async function obsoleteUiOutput(files: FileSource, sourceDirectory: string, outputDirectory: string): Promise<readonly string[]> {
  if ((await fileExists(files, join(sourceDirectory, sourceEntry("ui")))) || !(await fileExists(files, join(outputDirectory, "ui.js")))) {
    return [];
  }
  return [join(outputDirectory, "ui.js")];
}

// The install funnel refuses a bundle whose `ui.js` and `uiEntry` disagree, in both directions.
function uiEntryDiagnostics(manifestPath: string, manifest: PluginManifest, authoredUi: boolean): readonly PluginAuthorDiagnostic[] {
  const uiSource = sourceEntry("ui");
  const declaresUi = manifest.uiEntry !== undefined;
  if (declaresUi === authoredUi) {
    return [];
  }
  const message = declaresUi
    ? `manifest.json declares uiEntry but ${uiSource} is not authored, so the bundle has no ui.js`
    : `${uiSource} is authored but manifest.json declares no uiEntry`;
  return [{ file: manifestPath, line: 1, column: 1, message }];
}

// The manifest's surface declarations meet the registrations the MAIN script makes: no other runtime registers one,
// and a main compile that failed already names its own reason, so there is no registration list to judge.
function declaredSurfaceDiagnostics(manifestPath: string, manifest: PluginManifest, main: RuntimeResult | undefined): readonly PluginAuthorDiagnostic[] {
  if (manifest.surfaces === undefined || main === undefined || main.diagnostics.length > 0) {
    return [];
  }
  return declaredSurfaceProblems(manifestPath, manifest.surfaces, main.registered);
}

async function compileWithManifest(
  project: PluginAuthorProject,
  files: FileSource,
): Promise<{ readonly result: PluginAuthorResult; readonly manifestBytes: Uint8Array | undefined }> {
  const { pluginDirectory, sdkDirectory } = project;
  const sourceDirectory = project.sourceDirectory ?? pluginDirectory;
  const outputDirectory = project.outputDirectory ?? join(pluginDirectory, ".orb-plugin", "build");
  const manifestPath = join(pluginDirectory, PLUGIN_MANIFEST_ENTRY);
  const manifestBytes = await files.readBytes(manifestPath);
  const checkedManifest = manifestBytes === undefined ? undefined : checkManifest(manifestPath, manifestBytes);
  const manifest = checkedManifest?.manifest;
  const frame = await compileFrame(files, sdkDirectory, sourceDirectory, project.compilerObserver);
  const runtimeResults = await Promise.all(
    (["main", "ui"] as const).map((runtime) =>
      compileRuntime({
        files,
        sdkDirectory,
        sourceDirectory,
        outputDirectory,
        runtime,
        frame,
        ...(project.compilerObserver === undefined ? {} : { observer: project.compilerObserver }),
        ...(manifest === undefined ? {} : { declaredCapabilities: new Set<string>(manifest.capabilities) }),
      }),
    ),
  );
  const missingUiSource = !(await fileExists(files, join(sourceDirectory, sourceEntry("ui"))));
  const diagnostics = [
    ...(checkedManifest?.diagnostics ?? []),
    ...(manifest === undefined ? [] : uiEntryDiagnostics(manifestPath, manifest, !missingUiSource)),
    ...(manifest === undefined ? [] : declaredSurfaceDiagnostics(manifestPath, manifest, runtimeResults[0])),
    ...(await legacyOutputDiagnostics(files, sourceDirectory)),
    ...frame.diagnostics,
    ...runtimeResults.flatMap((result) => result.diagnostics),
  ];
  const sourceUiOutput = join(sourceDirectory, "ui.js");
  if (missingUiSource && (await fileExists(files, sourceUiOutput))) {
    diagnostics.push({ file: sourceUiOutput, line: 1, column: 1, message: `ui.js exists without authored ${sourceEntry("ui")}` });
  }
  return {
    result: {
      artifacts: diagnostics.length === 0 ? runtimeResults.flatMap((result) => (result.artifact === undefined ? [] : [result.artifact])) : [],
      diagnostics,
      obsoleteOutputPaths: await obsoleteUiOutput(files, sourceDirectory, outputDirectory),
    },
    manifestBytes,
  };
}

/** Compile each authored runtime. A `manifest.json` beside the plugin is validated and cross-checked against
 *  the scripts; a project with none compiles on its own. */
export async function compilePluginDirectory(project: PluginAuthorProject): Promise<PluginAuthorResult> {
  return (await compileWithManifest(project, DISK_SOURCE)).result;
}

/**
 * Compile a plugin held in memory, as {@link compilePluginDirectory} compiles one on disk.
 * @param files - every file the project can read, the SDK declarations included, keyed by absolute host path. The
 * compiler also reads the TypeScript lib directory from disk; every other path reads as missing.
 */
export async function compilePluginFiles(project: PluginAuthorProject, files: ReadonlyMap<string, Uint8Array>): Promise<PluginAuthorResult> {
  return (await compileWithManifest(project, memorySource(files))).result;
}

export function formatPluginAuthorDiagnostics(repoRoot: string, diagnostics: readonly PluginAuthorDiagnostic[]): string {
  return diagnostics.map((diagnostic) => `${relative(repoRoot, diagnostic.file)}:${diagnostic.line}:${diagnostic.column} ${diagnostic.message}`).join("\n");
}

export async function writePluginArtifacts(result: PluginAuthorResult): Promise<void> {
  if (result.diagnostics.length > 0) {
    throw new Error("cannot write plugin artifacts while author diagnostics are present");
  }
  await Promise.all([
    ...result.obsoleteOutputPaths.map((path) => rm(path, { force: true })),
    ...result.artifacts.map(async (artifact) => {
      await mkdir(dirname(artifact.outputPath), { recursive: true });
      const temporary = `${artifact.outputPath}.tmp-${process.pid}`;
      try {
        await writeFile(temporary, artifact.bytes);
        await rename(temporary, artifact.outputPath);
      } finally {
        await rm(temporary, { force: true });
      }
    }),
  ]);
}

export async function stalePluginArtifacts(result: PluginAuthorResult): Promise<readonly string[]> {
  const stale: string[] = [...result.obsoleteOutputPaths];
  for (const artifact of result.artifacts) {
    let current: Buffer;
    try {
      current = await readFile(artifact.outputPath);
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
      stale.push(artifact.outputPath);
      continue;
    }
    if (!current.equals(artifact.bytes)) {
      stale.push(artifact.outputPath);
    }
  }
  return stale;
}

const BUNDLE_MTIME_MS = 331_257_600_000;

async function optionalAssetEntries(pluginDirectory: string): Promise<ReadonlyArray<readonly [string, Uint8Array]>> {
  const assetDirectory = join(pluginDirectory, "ui", "assets");
  let entries: Dirent[];
  try {
    entries = await readdir(assetDirectory, { withFileTypes: true });
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
  const nested = entries.filter((entry) => !entry.isFile());
  if (nested.length > 0) {
    throw new Error(
      `plugin assets must be files directly under ui/assets: ${nested
        .map((entry) => entry.name)
        .toSorted((left, right) => left.localeCompare(right))
        .join(", ")}`,
    );
  }
  const assets: Array<readonly [string, Uint8Array]> = [];
  for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
    assets.push([`ui/assets/${entry.name}`, new Uint8Array(await readFile(join(assetDirectory, entry.name)))]);
  }
  return assets;
}

/** Compile and deterministically pack the public install artifact. The application still runs its own
 * install-funnel validation over these bytes; this function owns artifact construction for first- and
 * third-party authors so templates never copy a private packer. */
export async function packPluginDirectory(project: PluginAuthorProject): Promise<PluginAuthorBundleResult> {
  const { result, manifestBytes } = await compileWithManifest(project, DISK_SOURCE);
  if (manifestBytes === undefined) {
    const file = join(project.pluginDirectory, PLUGIN_MANIFEST_ENTRY);
    return { ...result, diagnostics: [...result.diagnostics, { file, line: 1, column: 1, message: `${PLUGIN_MANIFEST_ENTRY} is required` }], bundle: null };
  }
  if (result.diagnostics.length > 0) {
    return { ...result, bundle: null };
  }
  const main = result.artifacts.find((artifact) => artifact.runtime === "main");
  if (main === undefined) {
    throw new Error("plugin author compiler produced no main artifact");
  }
  const ui = result.artifacts.find((artifact) => artifact.runtime === "ui");
  // The bundle's files by archive path: the manifest and the runtimes, then the plugin's own asset paths.
  const files: readonly (readonly [string, Uint8Array])[] = [
    [PLUGIN_MANIFEST_ENTRY, manifestBytes],
    ["main.js", main.bytes],
    ...(ui === undefined ? [] : [["ui.js", ui.bytes] as const]),
    ...(await optionalAssetEntries(project.pluginDirectory)),
  ];
  const entries = Object.fromEntries(
    files.map(([path, bytes]): [string, [Uint8Array, { readonly mtime: number }]] => [path, [bytes, { mtime: BUNDLE_MTIME_MS }]]),
  );
  return { ...result, bundle: zipSync(entries) };
}
