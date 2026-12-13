// One world on the TypeScript 7.1 API, judging one mutant per layer snapshot. An importer reads a file only through
// its declaration, so the importers are checked only when the mutant changed the file's declaration emit, and the
// whole program when that emit augments, or the import graph (tooling/src/floor/typescript/import-graph.ts) says the
// file reaches past its importers.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isPlainObject } from "@orb/kit/guards";
import type { Location, Mutant, Position } from "@stryker-mutator/api/core";
import type { APIRequestGenerator, Diagnostic, Program, Snapshot } from "@typescript/native/sync";
import { API, all, formatDiagnostics } from "@typescript/native/sync";
import { isLibrarySource } from "../../brand-names/index.ts";
import type { Splice } from "../../floor/typescript/import-graph.ts";
import { addedErrors, augments, errorsOf, ImportGraph, spliced } from "../../floor/typescript/import-graph.ts";
import { workspacePackageRoots } from "../../package-effects/index.ts";

// Far under the server's batch page and V8's spread-argument ceiling.
const BATCH = 5000;

// The classic Stryker checker's own overrides: an emptied body or an orphaned local is a code-quality finding, not a type error.
const CHECKER_OPTION_OVERRIDES = { allowUnreachableCode: true, noUnusedLocals: false, noUnusedParameters: false } as const;

/** What one mutant broke, and every file the judgement read. */
export interface MutantVerdict {
  /** The errors the mutant added over the unmutated world; empty when the mutant compiles. */
  readonly errors: readonly Diagnostic[];
  readonly checked: readonly string[];
}

/** The mutant fields a judgement reads. */
export type MutantEdit = Pick<Mutant, "fileName" | "location" | "replacement">;

interface Original {
  readonly text: string;
  readonly lineStarts: readonly number[];
}

// The same line breaks TypeScript counts, so a Stryker line and column land where the classic checker puts them.
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/gu;

function original(text: string): Original {
  return { text, lineStarts: [0, ...[...text.matchAll(LINE_BREAK)].map((match) => match.index + match[0].length)] };
}

function offsetOf({ lineStarts }: Original, { line, column }: Position): number {
  const start = lineStarts[line];
  if (start === undefined) {
    throw new Error(`a mutant names line ${String(line)} past the end of its file`);
  }
  return start + column;
}

const spliceOf = (file: Original, { start, end }: Location, replacement: string): Splice => ({
  start: offsetOf(file, start),
  end: offsetOf(file, end),
  text: replacement,
});

function* fileErrors(program: Program, file: string): APIRequestGenerator<readonly Diagnostic[]> {
  const [syntactic, semantic] = yield* all(program.getSyntacticDiagnostics.gen(file), program.getSemanticDiagnostics.gen(file));
  return [...errorsOf(syntactic), ...errorsOf(semantic)];
}

const DECLARATION_FILE = ".d.ts";

function* declarationOf(program: Program, file: string): APIRequestGenerator<string> {
  const emit = yield* program.getDeclarationEmit.gen([file]);
  return [...emit.outputFiles.values()].map(({ text }) => text).join("\n");
}

/** One world's program in its own TypeScript 7.1 process, with the classic checker's option overrides. */
export class MutantWorld implements Disposable {
  readonly #api: API;
  readonly #root: string;
  readonly #layer: Readonly<Record<string, string>>;
  readonly #config: string;
  readonly #base: Snapshot;
  readonly #baseProgram: Program;
  readonly #held: ReadonlySet<string>;
  readonly #originals = new Map<string, Original>();
  readonly #baseErrors = new Map<string, readonly Diagnostic[]>();
  readonly #baseDeclarations = new Map<string, string>();
  #imports: ImportGraph | undefined;
  #ownSources: readonly string[] | undefined;

  private constructor(api: API, root: string, config: string) {
    this.#api = api;
    this.#root = root;
    this.#config = config;
    const read = api.readConfigFile(config);
    if (read.error !== undefined) {
      throw new Error(`${config}: ${read.error.text}`);
    }
    const json: unknown = read.config;
    if (!isPlainObject(json)) {
      throw new Error(`${config}: the config is not an object`);
    }
    const compilerOptions = isPlainObject(json["compilerOptions"]) ? json["compilerOptions"] : {};
    this.#layer = { [config]: JSON.stringify({ ...json, compilerOptions: { ...compilerOptions, ...CHECKER_OPTION_OVERRIDES } }) };
    this.#base = this.#snapshot({});
    this.#baseProgram = this.#programOf(this.#base);
    this.#held = new Set(this.#baseProgram.getSourceFileNames());
  }

  /** Open `config`, a path relative to `root`, in a new API process. */
  static open(root: string, config: string): MutantWorld {
    // a world that fails to open takes its compiler process down with it; one that opens owns the process
    using opening = new DisposableStack();
    // biome-ignore lint/nursery/useDisposables: the stack closes the API on a failed open, and the world on a good one
    const api = opening.use(new API({ cwd: root }));
    const world = new MutantWorld(api, root, resolve(root, config));
    opening.move();
    return world;
  }

  #snapshot(files: Readonly<Record<string, string>>): Snapshot {
    return this.#api.createSnapshot({ openProjects: [this.#config], fileSystem: { kind: "layer", files: { ...this.#layer, ...files } } });
  }

  #programOf(snapshot: Snapshot): Program {
    const project = snapshot.getConfiguredProject(this.#config);
    if (project === undefined) {
      throw new Error(`${this.#config}: the TypeScript 7.1 API loaded no project`);
    }
    return project.program;
  }

  #batch<T>(requests: readonly APIRequestGenerator<T>[]): T[] {
    const results: T[] = [];
    for (let start = 0; start < requests.length; start += BATCH) {
      results.push(...this.#api.batch(...requests.slice(start, start + BATCH)));
    }
    return results;
  }

  /** Whether the world's program holds the absolute file. A mutant outside it passes, as in the classic checker. */
  has(file: string): boolean {
    return this.#held.has(file);
  }

  #original(file: string): Original {
    const known = this.#originals.get(file);
    if (known !== undefined) {
      return known;
    }
    const read = original(readFileSync(file, "utf8"));
    this.#originals.set(file, read);
    return read;
  }

  // Kept, not required to be empty: a world that already carries an error still judges a mutant by what it adds.
  #baseErrorsOf(files: readonly string[]): readonly Diagnostic[] {
    const missing = files.filter((file) => !this.#baseErrors.has(file));
    const found = this.#batch(missing.map((file) => fileErrors(this.#baseProgram, file)));
    for (const [at, file] of missing.entries()) {
      this.#baseErrors.set(file, found[at] ?? []);
    }
    return files.flatMap((file) => this.#baseErrors.get(file) ?? []);
  }

  #baseDeclaration(file: string): string {
    const known = this.#baseDeclarations.get(file);
    if (known !== undefined) {
      return known;
    }
    const [declaration = ""] = this.#batch([declarationOf(this.#baseProgram, file)]);
    this.#baseDeclarations.set(file, declaration);
    return declaration;
  }

  // The files an importer or a reader can be: the world's own sources, by the program's answer under isLibrarySource,
  // so a store-linked dependency stays out and a workspace package linked through node_modules stays in. Built on the
  // first changed declaration only, as the import graph is.
  #worldSources(): readonly string[] {
    if (this.#ownSources !== undefined) {
      return this.#ownSources;
    }
    const names = [...this.#held].filter((name) => !name.endsWith(DECLARATION_FILE));
    const metadata = this.#batch(names.map((name) => this.#baseProgram.getSourceFileMetadata.gen(name)));
    const workspace = new Set(workspacePackageRoots(this.#root));
    this.#ownSources = names.filter((_, at) => {
      const meta = metadata[at];
      return meta !== undefined && !isLibrarySource({ external: meta.isFromExternalLibrary, workspacePackage: workspace.has(meta.packageJsonDirectory) });
    });
    return this.#ownSources;
  }

  // Built on the first changed declaration only: most runs never need it, and it reads every source file's imports.
  #importGraph(): ImportGraph {
    if (this.#imports === undefined) {
      const sources = this.#batch(this.#worldSources().map((name) => this.#baseProgram.getSourceFile.gen(name))).flatMap((source) =>
        source === undefined ? [] : [source],
      );
      this.#imports = ImportGraph.build(this.#baseProgram, (requests) => this.#batch(requests), sources);
    }
    return this.#imports;
  }

  #errorsIn(program: Program, files: readonly string[], edit: { readonly file: string; readonly splice: Splice }): readonly Diagnostic[] {
    const found = this.#batch(files.map((file) => fileErrors(program, file)));
    return addedErrors(this.#baseErrorsOf(files), found.flat(), new Map([[edit.file, [edit.splice]]])).map(({ diagnostic }) => diagnostic);
  }

  /** Judge one mutant against the unmutated world. */
  judge({ fileName, location, replacement }: MutantEdit): MutantVerdict {
    const file = resolve(fileName);
    if (!this.has(file)) {
      return { errors: [], checked: [] };
    }
    const base = this.#original(file);
    const edit = { file, splice: spliceOf(base, location, replacement) };
    // The snapshot holds the compiler-side handle and goes when the judgement ends. A project's program owns no snapshot,
    // so its dispose releases nothing.
    using snapshot = this.#snapshot({ [file]: spliced(base.text, [edit.splice]) });
    using program = this.#programOf(snapshot);
    const own = this.#errorsIn(program, [file], edit);
    if (own.length > 0) {
      return { errors: own, checked: [file] };
    }
    const [declaration = ""] = this.#batch([declarationOf(program, file)]);
    const baseDeclaration = this.#baseDeclaration(file);
    if (declaration === baseDeclaration) {
      return { errors: [], checked: [file] };
    }
    // An importer that augments carries the mutated file's shape to readers that import neither of them; the graph
    // widens to the whole program for it, as it does for an emit that augments.
    const readers = this.#importGraph().readers(file, augments(declaration) || augments(baseDeclaration));
    return { errors: this.#errorsIn(program, readers, edit), checked: [file, ...readers] };
  }

  /** The errors as compiler-formatted text. */
  format(errors: readonly Diagnostic[]): string {
    return formatDiagnostics(errors, this.#api);
  }

  // A dead compiler fails each release with EBADF; the API still closes, last, and the first failure is rethrown.
  [Symbol.dispose](): void {
    using closing = new DisposableStack();
    closing.defer(() => {
      this.#api.close();
    });
    closing.defer(() => {
      this.#base.dispose();
    });
    closing.use(this.#baseProgram);
  }
}
