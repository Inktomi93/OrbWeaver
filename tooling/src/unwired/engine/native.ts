// The TypeScript 7.1 API (`@typescript/native/sync`) as the reference graph, brand-flow and the mutation runner open it:
// one API process per program, the graph's merged one or a single world's. Every query goes through a batch: one IPC
// round trip per query is ~500x slower.
//
// - A batch settles all its generators together: each round sends every generator's next distinct request, so a batch
//   takes as many rounds as its deepest chain, however many generators it holds. A batch inside a batch throws.
// - Answers are memoized until `releaseAnswers`, so a later batch asks no request again; a binary syntax-tree answer
//   (a source file's whole tree) serves its own round only, as the client's source-file cache owns the file.
//
// The API's compiler process is private to it, and its socket mode is refused by the sync client, so the process is
// read from Node's `child_process` diagnostics channel while the API's constructor spawns it, and published on
// COMPILER_CHANNEL for whoever measures or watches the run.
//
// Disposing an API kills its compiler, but Node reaps a child only on a turn of its loop, and a graph run is synchronous
// for most of its length, so a closed compiler stays a defunct child until the run yields. The graph session awaits
// every compiler it watched (`CompilerWatch.reaped` in `compiler-watch.ts`) as it closes; until then the defunct
// children pile up, one per closed world, which holds pids and no memory.
import type { ChildProcess } from "node:child_process";
import { channel, subscribe, unsubscribe } from "node:diagnostics_channel";
import { relative, resolve } from "node:path";
import process from "node:process";
import { errorMessage } from "@orb/kit/error-message";
import type {
  ArrowFunction,
  ComputedPropertyName,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  Identifier,
  MethodDeclaration,
  Node,
  NoSubstitutionTemplateLiteral,
  SourceFile,
  StringLiteral,
} from "@typescript/native/ast";
import {
  isArrowFunction,
  isBlock,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isMethodDeclaration,
  isModuleDeclaration,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isReturnStatement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type {
  APIRequestGenerator,
  Checker,
  ConfiguredProjectId,
  LanguageService,
  Symbol as NativeSymbol,
  NodeHandle,
  Program,
  ProgramStatisticsResponse,
  ProjectId,
  ReferencedSymbolEntry,
  RetainedSourceFile,
  SignatureUsage,
  Snapshot,
  TimingAccumulators,
  Type,
} from "@typescript/native/sync";
import { API, all, isRemoteNode, SymbolFlags } from "@typescript/native/sync";
import { isLibrarySource, packageNameOf } from "../../brand-names/index.ts";
import type { ParentGuard } from "../../floor/process/proc.ts";
import { killWithParent, spawnedChild } from "../../floor/process/proc.ts";
import { editorLineOf } from "../../floor/typescript/editor-lines.ts";
import { moduleSpecifiers } from "../../floor/typescript/import-graph.ts";
import { workspacePackageRoots } from "../../package-effects/index.ts";
import type { Site } from "./classify.ts";
import { bridgedConfigText, MERGED_CONFIG, mergedConfigText, WorldConfigs } from "./worlds.ts";

// The most requests one array-form ask or one round's wire page holds: far under the server's batch page and V8's
// spread-argument ceiling.
const BATCH = 5000;
// The generator steps between two heartbeat checks inside a batch.
const TICK_STEPS = 4096;

// A list in pieces of at most BATCH, for the wire's array-form requests.
const chunked = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / BATCH) }, (_, at) => items.slice(at * BATCH, (at + 1) * BATCH));

/** The diagnostics channel every compiler process a world starts is published on, as a {@link CompilerStart}. */
export const COMPILER_CHANNEL = "orbweaver:unwired:compiler";

/** One compiler process a world started, the config its program serves, and the guard that kills it if this process
 *  dies first (proc.ts killWithParent). */
export interface CompilerStart {
  readonly process: ChildProcess;
  readonly config: string;
  readonly guard?: ChildProcess;
}

/** The channel each compiler process is published on again, as a {@link CompilerEnding}, just before its API closes it. A
 *  compiler's kernel high-water mark is gone once it exits, and one can start, serve and close inside a single
 *  synchronous call that no timed sample falls in, so a sampler reads each compiler's memory a last time here. */
export const COMPILER_ENDING_CHANNEL = "orbweaver:unwired:compiler-ending";

/** A compiler its API is about to close, and whether the compiler still answered a request then.
 *  @remarks A compiler a signal killed during a synchronous run is not yet reaped when the run's `using` closes it, so
 *  its exit is not known there; whether it still answers is the only thing that tells the API's own close from a death
 *  that came first. */
export interface CompilerEnding extends CompilerStart {
  readonly answering: boolean;
}

const compilerStarts = channel(COMPILER_CHANNEL);
const compilerEndings = channel(COMPILER_ENDING_CHANNEL);
// What a compiler that parses texts outside any program serves.
const PARSE_ALONE = "(texts parsed alone)";
// Node publishes each spawned process here, as `{ process }`, synchronously inside the spawn.
const CHILD_PROCESS_CHANNEL = "child_process";

/** A message read off {@link COMPILER_CHANNEL} as the compiler start it is. */
export function compilerStartOf(message: unknown): CompilerStart | undefined {
  const child = spawnedChild(message);
  if (!(child !== undefined && typeof message === "object" && message !== null && "config" in message && typeof message.config === "string")) {
    return undefined;
  }
  const guard = "guard" in message ? spawnedChild({ process: message.guard }) : undefined;
  return guard === undefined ? { process: child, config: message.config } : { process: child, config: message.config, guard };
}

/** A message read off {@link COMPILER_ENDING_CHANNEL} as the compiler ending it is. */
export function compilerEndingOf(message: unknown): CompilerEnding | undefined {
  const start = compilerStartOf(message);
  return start !== undefined && typeof message === "object" && message !== null && "answering" in message && typeof message.answering === "boolean"
    ? { ...start, answering: message.answering }
    : undefined;
}

// An API that announces its compiler processes on COMPILER_ENDING_CHANNEL before its dispose closes them; `using` and
// NativeWorld both close through dispose.
class MeasuredAPI extends API {
  readonly #starts: readonly CompilerStart[];
  readonly #guards: readonly ParentGuard[];

  constructor(options: ConstructorParameters<typeof API>[0], starts: readonly CompilerStart[], guards: readonly ParentGuard[]) {
    super(options);
    this.#starts = starts;
    this.#guards = guards;
  }

  // One stateless request: a dead compiler's channel refuses it, whatever the error says.
  #answers(): boolean {
    try {
      this.getDefaultFormatCodeSettings();
      return true;
    } catch {
      return false;
    }
  }

  override [Symbol.dispose](): void {
    const answering = this.#starts.length > 0 && this.#answers();
    for (const start of this.#starts) {
      compilerEndings.publish({ ...start, answering } satisfies CompilerEnding);
    }
    super[Symbol.dispose]();
    for (const guard of this.#guards) {
      guard[Symbol.dispose]();
    }
  }
}

/** An API whose compiler process is published on {@link COMPILER_CHANNEL}: the constructor spawns it synchronously, so
 *  every process spawned meanwhile is the API's. Dispose it, never `close` it, so the process is also published on
 *  {@link COMPILER_ENDING_CHANNEL}. */
export function startAPI(options: ConstructorParameters<typeof API>[0], config: string): API {
  const spawned: ChildProcess[] = [];
  const starts: CompilerStart[] = [];
  // each compiler dies with this process, as no exit handler runs on a fatal abort (proc.ts killWithParent)
  const guards: ParentGuard[] = [];
  const take = (message: unknown): void => {
    const child = spawnedChild(message);
    if (child !== undefined) {
      spawned.push(child);
    }
  };
  subscribe(CHILD_PROCESS_CHANNEL, take);
  try {
    return new MeasuredAPI(options, starts, guards);
  } finally {
    unsubscribe(CHILD_PROCESS_CHANNEL, take);
    for (const { child, guard } of spawned.map((each) => ({ child: each, guard: killWithParent(each) }))) {
      const start = (guard === null ? { process: child, config } : { process: child, config, guard: guard.process }) satisfies CompilerStart;
      guards.push(...(guard === null ? [] : [guard]));
      starts.push(start);
      compilerStarts.publish(start);
    }
  }
}

/** The two steps of a throwaway trial: making its snapshot and asking its program. */
export const TRIAL_STEPS = ["snapshot", "diagnostics"] as const;
export type TrialStep = (typeof TRIAL_STEPS)[number];

/** The name {@link NativeWorld.libraryOf} gives the compiler's own default library files, which belong to no manifest. */
export const DEFAULT_LIBRARY = "(default library)";

/** A node's place for an error: its file, span and syntax kind, and whether it came from the program's own tree (a
 *  token the AST navigator makes for syntax with no node does not). */
export function nodePlace(node: Node): string {
  const file = node.getSourceFile().fileName;
  const origin = isRemoteNode(node) ? "program tree" : "navigator token";
  return `${file} pos=${String(node.pos)} end=${String(node.end)} ${SyntaxKind[node.kind]} (${origin})`;
}

/** {@link walkTree}'s answer for a node whose children stay unwalked. */
export const SKIP: unique symbol = Symbol("skip");

/** How {@link walkTree} walks: a node's children, and what it does entering and leaving each node. */
export interface TreeWalk<N, S> {
  /** The state a root's entry gets as its parent's. */
  readonly top: S;
  readonly children: (node: N) => readonly N[];
  /** Gets the state its parent's entry gave and gives the node's own, or {@link SKIP} to leave its children unwalked. */
  readonly enter: (node: N, parent: S) => S | typeof SKIP;
  /** Gets a walked node's own state once its children are done. */
  readonly leave?: (node: N, own: S) => void;
  /** Names a node for a {@link WalkOverflow}: its file, kind and position. */
  readonly place?: (node: N) => string;
}

/** A stack overflow inside a walk's callbacks, naming the node the walk was at; the overflow itself is the cause. An
 *  overflow of a walk nested inside another's callback names the inner walk's node, the nearest to the recursion. */
export class WalkOverflow extends RangeError {
  override name = "WalkOverflow";
}

/**
 * Walk the trees from `roots`, each root entered, parents first and siblings in tree order, on an explicit stack: a real
 * function body can nest deeper than Node's call stack (a long `a + b + …` chain nests one level per term), so no walk
 * over a tree recurses.
 */
export function walkTree<N, S>(roots: readonly N[], { top, children, enter, leave, place }: TreeWalk<N, S>): void {
  type Frame = { readonly node: N; readonly parent: S } | { readonly left: N; readonly own: S };
  const stack: Frame[] = roots.toReversed().map((node) => ({ node, parent: top }));
  let at: N | undefined;
  // one try around the whole walk: a callback that recurses past the call stack is named by the node it was given
  try {
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      if ("left" in frame) {
        at = frame.left;
        leave?.(frame.left, frame.own);
        continue;
      }
      at = frame.node;
      const own = enter(frame.node, frame.parent);
      if (own === SKIP) {
        continue;
      }
      if (leave !== undefined) {
        stack.push({ left: frame.node, own });
      }
      stack.push(
        ...children(frame.node)
          .toReversed()
          .map((node) => ({ node, parent: own })),
      );
    }
  } catch (error) {
    if (error instanceof RangeError && !(error instanceof WalkOverflow) && place !== undefined && at !== undefined) {
      throw new WalkOverflow(`a walk overflowed the call stack at ${place(at)}`, { cause: error });
    }
    throw error;
  }
}

/** A node's children in `forEachChild`'s order; none for a file the world does not hold. */
export function childrenOf(node: Node | undefined): readonly Node[] {
  const out: Node[] = [];
  // block body: a truthy callback result stops forEachChild
  node?.forEachChild((child) => {
    out.push(child);
  });
  return out;
}

/** {@link walkTree} over the program's tree with no state: `enter` answers whether to walk a node's children. */
export function walkNodes(roots: readonly Node[], enter: (node: Node) => boolean): void {
  walkTree(roots, { top: null, children: childrenOf, enter: (node) => (enter(node) ? null : SKIP), place: nodePlace });
}

/** The deepest node of the program's tree whose text, trivia aside, holds `position`. */
export function deepestAt(source: SourceFile, position: number): Node | undefined {
  let found: Node | undefined;
  // the full span is tested before the start: `getStart` scans leading trivia, so asking it of every sibling on the path
  // rescans every doc comment
  walkNodes(childrenOf(source), (node) => {
    const holds = node.pos <= position && position < node.end && position >= node.getStart(source);
    if (holds) {
      found = node;
    }
    return holds;
  });
  return found;
}

/** The name a site key points at: the deepest node of the program's tree that starts at `position`, the rule a key
 *  is minted by (a declaration's name or a reference's start, so a computed name is its whole `[…]`), or a string
 *  literal whose reported span starts inside its quote. Undefined when no node starts there: a reference in a doc
 *  comment names no code. A tree walk, never a token lookup: the navigator makes its own tokens for syntax the tree
 *  holds no node for, and the checker takes none of them. */
export function nameAt(source: SourceFile, position: number): Node | undefined {
  const found = deepestAt(source, position);
  const start = found?.getStart(source);
  return start === position || (found !== undefined && (isStringLiteral(found) || isNoSubstitutionTemplateLiteral(found)) && start === position - 1)
    ? found
    : undefined;
}

/** Whether a compiler-owned bitfield carries `flag`. */
export function hasFlag(flags: number, flag: number): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript symbol and type flags are compiler-owned bitfields.
  return (flags & flag) !== 0;
}

/** One reference to a function of ours: the name, and the call it is the callee of, when it is one. */
export interface CallUsage {
  readonly name: Node;
  readonly call: Node | undefined;
}

/** A world's source files, and the root files its config names rather than reaches through imports. */
export interface WorldFiles {
  readonly held: ReadonlySet<string>;
  readonly roots: ReadonlySet<string>;
}

const DECLARATION_FILE = ".d.ts";
const workspaceDirs = (root: string): ReadonlySet<string> => new Set(workspacePackageRoots(root));

// A file the program loaded from a package that is not the workspace's own, under isLibrarySource.
const fromLibrary = (meta: { readonly isFromExternalLibrary: boolean; readonly packageJsonDirectory: string }, workspace: ReadonlySet<string>): boolean =>
  isLibrarySource({ external: meta.isFromExternalLibrary, workspacePackage: workspace.has(meta.packageJsonDirectory) });

// Which program files are the tree's own, by the program's answer rather than the path's text: a dependency resolved
// through a pnpm symlink outside any node_modules directory is still a library, and a workspace package reached through
// node_modules is still ours (the program flags it external, as it was resolved from node_modules, so the workspace's
// own package directories answer for it). A declaration file is ours only where `declaration` keeps it.
function ownSources(api: API, program: Program, own: { readonly workspace: ReadonlySet<string>; readonly keep: (name: string) => boolean }): readonly string[] {
  const { workspace, keep } = own;
  const names = program.getSourceFileNames();
  const kept: string[] = [];
  for (const start of pageStarts(names.length)) {
    const page = names.slice(start, start + BATCH);
    const metadata = api.batch(...page.map((name) => program.getSourceFileMetadata.gen(name)));
    for (const [at, name] of page.entries()) {
      const meta = metadata[at];
      const library = meta === undefined || meta.isDefaultLibrary || fromLibrary(meta, workspace);
      if (!library && (!name.endsWith(DECLARATION_FILE) || keep(name))) {
        kept.push(name);
      }
    }
  }
  return kept;
}

type Request = APIRequestGenerator extends Generator<infer Yielded, unknown, unknown> ? Yielded : never;

interface Pending {
  readonly generator: APIRequestGenerator;
  readonly finish: (value: unknown) => void;
  readonly key: string;
  readonly request: Request;
  /** The share of a {@link NativeWorld.batchShares} run the request is asked for, or {@link NO_SHARE}. */
  readonly share: number;
}

// The share of a plain batch's requests: a batch run as one share counts nothing apart.
const NO_SHARE = -1;

// One world asks one snapshot of one project, so the two params every request carries say nothing about which answer it
// wants; leaving them out of the key keeps a whole-program walk's cache a fraction of the size. Only the params' own
// fields are left out: a nested field of either name is part of what the request asks.
const SESSION_FIELDS: ReadonlySet<string> = new Set(["snapshot", "project"]);
const SYMBOL_REFERENCE_FIELDS: ReadonlySet<string> = new Set(["id", "kind", "file", "snapshot", "project"]);

// A param's part of a request key. A symbol reference is its owner and id: its file descriptor is most of a request's
// bytes, and the path names the file within one snapshot. A string is quoted, so no name can spell a separator.
function paramKey(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value !== "object" || value === null) {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(paramKey).join(",")}]`;
  }
  if ("id" in value && typeof value.id === "number" && Object.keys(value).every((field) => SYMBOL_REFERENCE_FIELDS.has(field))) {
    const { kind, file, snapshot, project } = value as {
      readonly kind?: unknown;
      readonly file?: { readonly path?: unknown };
      readonly snapshot?: unknown;
      readonly project?: unknown;
    };
    return `${String(kind)}@${String(file?.path)}#${String(value.id)}/${String(snapshot)}/${String(project)}`;
  }
  return JSON.stringify(value);
}

function requestKey(request: Request): string {
  if (!("params" in request) || typeof request.params !== "object" || request.params === null) {
    return JSON.stringify(request);
  }
  const fields = Object.entries(request.params).filter(([field]) => !SESSION_FIELDS.has(field));
  return `${request.method}(${fields.map(([field, value]) => `${field}=${paramKey(value)}`).join(";")})`;
}

// The requests whose answer is a binary syntax tree, a source file's whole text among them. The answer memo never keeps
// one: a whole-tree pass that resolves declarations in many library files would hold every file's buffer until the
// pass ends, outside the heap.
const BINARY_ANSWERS: ReadonlySet<string> = new Set([
  "getSourceFile",
  "getCachedSourceFile",
  "getConfigSourceFile",
  "createSourceFile",
  "createSourceFileFromFile",
  "typeToTypeNode",
  "signatureToSignatureDeclaration",
  "symbolToEntityName",
  "symbolToExpression",
  "symbolToParameterDeclaration",
  "typeParameterToDeclaration",
  "indexInfoToIndexSignatureDeclaration",
] satisfies readonly Extract<Request, { readonly method: string }>["method"][]);

const isAll = (request: Request): request is Extract<Request, { readonly method: "__all" }> => "method" in request && request.method === "__all";

// A batch runs a `__defer` request as a join of the Flight whose generator it carries; nothing else here defers.
const JOIN = "__defer" satisfies Extract<Request, { readonly method: "__defer" }>["method"];

const isJoin = (request: Request): request is Extract<Request, { readonly method: typeof JOIN }> => "method" in request && request.method === JOIN;

// Each flight by the generator its joins carry, so the runner can land a flight it cannot finish.
const FLIGHTS = new WeakMap<APIRequestGenerator, { readonly fail: (error: unknown) => void }>();

/** One result several request generators of a batch read, made once: the first join starts its generator and carries
 *  its rounds, every later join waits without a step or a request, and a join after it landed returns at once. A
 *  throw is what the flight lands with: every join, waiting or later, throws it. */
export class Flight<T> {
  readonly #start: () => APIRequestGenerator<T>;
  #flown: APIRequestGenerator<void> | undefined;
  #landed: { readonly value: T } | { readonly error: unknown } | undefined;

  constructor(start: () => APIRequestGenerator<T>) {
    this.#start = start;
  }

  /** The flight's result, made by the first join of any generator in the batch. */
  *join(): APIRequestGenerator<T> {
    if (this.#landed === undefined) {
      this.#flown ??= this.#fly();
      yield { method: JOIN, deferred: this.#flown };
    }
    const landed = this.#landed;
    if (landed === undefined) {
      throw new Error("a flight resumed a join before it landed");
    }
    if ("error" in landed) {
      throw landed.error;
    }
    return landed.value;
  }

  #fly(): APIRequestGenerator<void> {
    const flown = this.#run();
    FLIGHTS.set(flown, {
      fail: (error) => {
        this.#landed ??= { error };
      },
    });
    return flown;
  }

  *#run(): APIRequestGenerator<void> {
    try {
      this.#landed = { value: yield* this.#start() };
    } catch (error) {
      this.#landed = { error };
    }
  }
}

// A generator waiting on a request or a flight, with where its answer goes and the share it asks for.
interface Parked {
  readonly generator: APIRequestGenerator;
  readonly finish: (value: unknown) => void;
  readonly share: number;
}

function* ask(request: Request): APIRequestGenerator<unknown> {
  const answer: unknown = yield request;
  return answer;
}

const pageStarts = (size: number): readonly number[] => Array.from({ length: Math.ceil(size / BATCH) }, (_, page) => page * BATCH);

/** What a world's batches cost: rounds to the compiler, distinct requests sent, asks the answer memo served, and the
 *  wall time spent inside {@link NativeWorld.batch}. */
export interface WorldStats {
  readonly batches: number;
  readonly rounds: number;
  readonly sent: number;
  readonly memoHits: number;
  readonly ms: number;
}

const NO_STATS: WorldStats = { batches: 0, rounds: 0, sent: 0, memoHits: 0, ms: 0 };

/** What one share of a {@link NativeWorld.batchShares} run asked, counted apart from the shares beside it. */
export interface ShareCost {
  /** The rounds that carried a request of the share. */
  readonly steps: number;
  /** The pages to the compiler that carried a request of the share. */
  readonly requests: number;
  /** The distinct requests the share put on the wire; one that another share asked in the same round counts for both. */
  readonly sent: number;
  readonly memoHits: number;
  /** Milliseconds from the run's start to the share's finish. */
  readonly ms: number;
  /** Every compiler's milliseconds, and the source files and nodes fetched, over the rounds that carried a request of
   *  the share, from each round's send through the steps it resumed, a program opened beside the world included; a
   *  round two shares asked in counts for both. Zero unless the world is timed. */
  readonly serverMs: number;
  readonly filesFetched: number;
  readonly nodesFetched: number;
}

// The shares that asked in a round, and every compiler's totals before it; null when the world is not timed.
interface MeasuredRound {
  readonly asking: readonly ShareTally[];
  readonly before: TimingAccumulators | null;
}

// A share's counters while its run is in flight.
type ShareTally = { -readonly [K in keyof ShareCost]: ShareCost[K] };

// The shares of a run in flight: each one's counters, and whether one finished in the round being resumed.
interface Shares {
  readonly tallies: readonly ShareTally[];
  readonly began: number;
  readonly releasePast: number;
  finished: boolean;
}

/** The compiler's totals before a world opens: a span that opened the world counts from these. */
export const NO_TIMING: TimingAccumulators = {
  requestCount: 0,
  roundTripMs: 0,
  bytesSent: 0,
  bytesReceived: 0,
  serverTimeMs: 0,
  transportOverheadMs: 0,
  nodesMaterialized: 0,
  sourceFilesFetched: 0,
  nodesFetched: 0,
};

const total = <K extends string>(parts: readonly Readonly<Record<K, number>>[], key: K): number => parts.reduce((sum, part) => sum + part[key], 0);

const sumStats = (parts: readonly WorldStats[]): WorldStats => ({
  batches: total(parts, "batches"),
  rounds: total(parts, "rounds"),
  sent: total(parts, "sent"),
  memoHits: total(parts, "memoHits"),
  ms: total(parts, "ms"),
});

const sumTiming = (parts: readonly TimingAccumulators[]): TimingAccumulators => ({
  requestCount: total(parts, "requestCount"),
  roundTripMs: total(parts, "roundTripMs"),
  bytesSent: total(parts, "bytesSent"),
  bytesReceived: total(parts, "bytesReceived"),
  serverTimeMs: total(parts, "serverTimeMs"),
  transportOverheadMs: total(parts, "transportOverheadMs"),
  nodesMaterialized: total(parts, "nodesMaterialized"),
  sourceFilesFetched: total(parts, "sourceFilesFetched"),
  nodesFetched: total(parts, "nodesFetched"),
});

// What the worlds opened beside one did, kept past their close.
interface BesideTotals {
  stats: WorldStats;
  compilerMs: number;
  timing: TimingAccumulators;
}

/** One world's program in its own TypeScript 7.1 process. */
export class NativeWorld implements Disposable {
  readonly config: string;
  readonly checker: Checker;
  /** The world's tsconfig reader, on the world's own compiler session. */
  readonly worldConfigs: WorldConfigs;
  /** The program, for what the checker does not answer: diagnostics, the files it loads, module resolution. */
  readonly program: Program;
  readonly #languageService: LanguageService;
  /** Every source file of the program outside node_modules, declaration files excluded. */
  readonly files: readonly SourceFile[];
  readonly #api: API;
  readonly #root: string;
  readonly #fileOfPath: ReadonlyMap<string, string>;
  readonly #sourceOf: ReadonlyMap<string, SourceFile>;
  readonly #answers = new Map<string>();
  // Tables whose answers live as long as the answer memo: releaseAnswers clears them with it.
  readonly #tables: Map<unknown, unknown>[] = [];
  // The asks a walk repeats most, by the API's own type and symbol objects (its registry holds one object per id in the
  // snapshot): a repeat is a map read, never a request generator, a request key or a runner step.
  readonly #symbolTypes = this.answerTable<NativeSymbol, Type>();
  readonly #typeProperties = this.answerTable<Type, readonly NativeSymbol[]>();
  readonly #namedProperties = this.answerTable<Type, Map<string, NativeSymbol | undefined>>();
  // Each function's references, by the function's node: kept past releaseAnswers, since keys, held texts and the value
  // tracer ask the callers of the same functions again and again.
  readonly #usages = new Map<string, readonly CallUsage[]>();
  #resolvedImports: ReadonlyMap<string, readonly (string | undefined)[]> | null = null;
  readonly #workspace: ReadonlySet<string>;
  readonly #stats = { batches: 0, rounds: 0, sent: 0, memoHits: 0, ms: 0 };
  #compilerMs = 0;
  #statisticsAsked = 0;
  readonly #timed: boolean;
  #steps = 0;
  // The world that opened this one beside itself, the ones open beside this one now, and what closed ones did: a scan
  // over this world counts every program it opened.
  #opener: NativeWorld | null = null;
  readonly #beside = new Set<NativeWorld>();
  readonly #closed: BesideTotals = { stats: NO_STATS, compilerMs: 0, timing: NO_TIMING };
  // The compiler's own totals as last read: a compiler that died answers no request, so these stand.
  #lastTiming: TimingAccumulators = NO_TIMING;
  /** Live sizes a run's heartbeat reads, by name: the world's own memos, and what a pass over the world registers. */
  readonly gauges = new Map<string, () => number>([
    ["answers", (): number => this.#answers.size],
    ["usages", (): number => this.#usages.size],
  ]);
  /** Live text a run's heartbeat reads, by name: what a pass over the world is doing now. */
  readonly activity = new Map<string, () => string>();
  /** Called while a batch settles, every {@link TICK_STEPS} generator steps and after every round: a synchronous batch
   *  runs no timer, so a run's heartbeat rides here. */
  onTick: (() => void) | null = null;
  /** Where a world reports a cleanup that failed while a batch was already throwing; a run points it at its log. */
  onCleanupFailure: (line: string) => void = (line) => {
    process.stderr.write(`${line}\n`);
  };
  // True while a batch settles: a generator that re-enters the world would read the outer round's answers around itself.
  #settling = false;
  readonly #snapshot: Snapshot;
  readonly #project: ConfiguredProjectId;

  private constructor(
    root: string,
    { config, text }: { readonly config: string; readonly text: string },
    { api, worldConfigs, timed }: { readonly api: API; readonly worldConfigs: WorldConfigs; readonly timed: boolean },
    declaration: (file: string) => boolean,
  ) {
    this.config = config;
    this.#timed = timed;
    this.#root = root;
    this.#api = api;
    this.worldConfigs = worldConfigs;
    const path = `${root}/${config}`;
    const snapshot = api.createSnapshot({ openProjects: [path], fileSystem: { kind: "layer", files: { [path]: text } } });
    const project = snapshot.getConfiguredProject(path);
    this.#snapshot = snapshot;
    if (project === undefined) {
      throw new Error(`${config}: the TypeScript 7.1 API loaded no project`);
    }
    this.#project = project.id;
    this.checker = project.checker;
    this.program = project.program;
    this.#languageService = project.languageService;
    this.#workspace = workspaceDirs(root);
    const names = ownSources(api, project.program, { workspace: this.#workspace, keep: (name) => declaration(relative(root, name)) });
    this.files = this.batch(names.map((name) => project.program.getSourceFile.gen(name))).flatMap((file) => (file === undefined ? [] : [file]));
    this.#fileOfPath = new Map(this.files.map((file) => [file.path, relative(root, file.fileName)]));
    this.#sourceOf = new Map(this.files.map((file) => [relative(root, file.fileName), file]));
  }

  // The world config is overlaid with the source bridge, so a world resolves workspace imports to their sources. The
  // compiler session that reads the configs is the one that serves the program.
  static open(root: string, config: string, declarations: ReadonlySet<string> = new Set(), timing = false): NativeWorld {
    return NativeWorld.#start(root, { config, timing, textOf: (configs) => bridgedConfigText(configs, config) }, (file) => declarations.has(file));
  }

  /** A program apart from this one over the same root (worlds.ts WORLDS_APART), whose batches beat this world's
   *  {@link NativeWorld.onTick}: a run's heartbeat reaches every program it walks. Its work counts in this world's
   *  {@link NativeWorld.stats}, {@link NativeWorld.compilerMs} and {@link NativeWorld.timing}, while open and after. */
  openBeside(config: string): NativeWorld {
    const world = NativeWorld.open(this.#root, config, new Set(), this.#timed);
    world.onTick = this.onTick;
    world.onCleanupFailure = this.onCleanupFailure;
    world.#opener = this;
    this.#beside.add(world);
    return world;
  }

  /** The merged program over every world (`mergedConfigText`), with the declaration files `declaration` keeps. */
  static openMerged(root: string, declaration: (file: string) => boolean, timing = false): NativeWorld {
    return NativeWorld.#start(root, { config: MERGED_CONFIG, timing, textOf: mergedConfigText }, declaration);
  }

  static #start(
    root: string,
    program: { readonly config: string; readonly timing: boolean; readonly textOf: (configs: WorldConfigs) => string },
    declaration: (file: string) => boolean,
  ): NativeWorld {
    // a world that fails to open takes its compiler process down with it; one that opens owns the process
    using opening = new DisposableStack();
    // biome-ignore lint/nursery/useDisposables: the stack disposes the session on a failed open, and the world on a good one
    const api = opening.use(startAPI({ cwd: root, collectTiming: program.timing }, program.config));
    const worldConfigs = new WorldConfigs(api, root);
    const world = new NativeWorld(
      root,
      { config: program.config, text: program.textOf(worldConfigs) },
      { api, worldConfigs, timed: program.timing },
      declaration,
    );
    opening.move();
    return world;
  }

  /** The file each module specifier of each program file resolves to, by the file's absolute name, in
   *  `moduleSpecifiers` order; undefined where the program resolves none. Resolved once in one batch and kept for the
   *  world's life, past {@link NativeWorld.releaseAnswers}, since a resolution never changes in one program. */
  resolvedImports(): ReadonlyMap<string, readonly (string | undefined)[]> {
    return this.#resolvedImports ?? this.batch([this.resolvedImportsOf()])[0] ?? new Map();
  }

  /** {@link NativeWorld.resolvedImports} inside a request generator. */
  *resolvedImportsOf(): APIRequestGenerator<ReadonlyMap<string, readonly (string | undefined)[]>> {
    if (this.#resolvedImports !== null) {
      return this.#resolvedImports;
    }
    const edges = this.files.flatMap((source) => moduleSpecifiers(source).map((specifier) => ({ from: source.fileName, specifier })));
    const resolved: ({ readonly resolvedFileName: string } | undefined)[] = [];
    // pieces under the argument limit `all` takes its generators by
    for (const piece of chunked(edges)) {
      resolved.push(...(yield* all(...piece.map(({ from, specifier }) => this.program.getResolvedModuleFromModuleSpecifier.gen(specifier, from)))));
    }
    const table = new Map<string, (string | undefined)[]>(this.files.map((source) => [source.fileName, []]));
    for (const [at, { from }] of edges.entries()) {
      table.get(from)?.push(resolved[at]?.resolvedFileName);
    }
    this.#resolvedImports = table;
    return table;
  }

  /** The tree the world's program reads, as an absolute directory. */
  get root(): string {
    return this.#root;
  }

  /** This world's batch totals, with every world opened beside it. */
  get stats(): WorldStats {
    return sumStats([this.#stats, this.#closed.stats, ...[...this.#beside].map((world) => world.stats)]);
  }

  /** The compiler's request totals, with every world opened beside it; zero unless the world was opened with timing.
   *  The requests {@link NativeWorld.statistics} sent for a run's progress lines are left out: they are the watch's,
   *  not the work's. */
  timing(): TimingAccumulators {
    return sumTiming([this.#ownTiming(), this.#closed.timing, ...[...this.#beside].map((world) => world.timing())]);
  }

  // The server's totals are a request: a dead compiler's channel refuses it, whatever the error says (as the API's own
  // ending probe reads it), and a run that measures must not die of its measuring.
  #ownTiming(): TimingAccumulators {
    try {
      const { totals } = this.#api.getTimingInfo();
      this.#lastTiming = { ...totals, requestCount: totals.requestCount - this.#statisticsAsked };
    } catch {
      return this.#lastTiming;
    }
    return this.#lastTiming;
  }

  /** Whether the world was opened with timing: a profiled run, whose passes may also measure themselves. */
  get timed(): boolean {
    return this.#timed;
  }

  /** The milliseconds batches spent waiting on the compiler, out of {@link WorldStats.ms}: the rest is Node's own work. */
  get compilerMs(): number {
    return [...this.#beside].reduce((sum, world) => sum + world.compilerMs, this.#compilerMs + this.#closed.compilerMs);
  }

  /** The program's node, symbol, type, instantiation and relation-cache counts, asked of the compiler now. */
  statistics(): ProgramStatisticsResponse {
    this.#statisticsAsked += 1;
    return this.program.getStatistics();
  }

  /** The compiler's CPU and heap profilers. */
  get debug(): API["debug"] {
    return this.#api.debug;
  }

  /** The repository-relative source files and root files of every world, listed in one session rather than one
   *  process per world. */
  static fileLists(root: string, configs: readonly string[], declarations: ReadonlySet<string> = new Set()): ReadonlyMap<string, WorldFiles> {
    using api = startAPI({ cwd: root }, configs.join(","));
    const worldConfigs = new WorldConfigs(api, root);
    const files = Object.fromEntries(configs.map((config) => [`${root}/${config}`, bridgedConfigText(worldConfigs, config)]));
    const snapshot = api.createSnapshot({ openProjects: Object.keys(files), fileSystem: { kind: "layer", files } });
    const keep = (name: string): boolean => declarations.has(relative(root, name));
    const workspace = workspaceDirs(root);
    return new Map(
      configs.map((config) => {
        const project = snapshot.getConfiguredProject(`${root}/${config}`);
        const held = new Set(project === undefined ? [] : ownSources(api, project.program, { workspace, keep }).map((name) => relative(root, name)));
        const roots = new Set((project?.parsedCommandLine.fileNames ?? []).map((name) => relative(root, name)).filter((name) => held.has(name)));
        return [config, { held, roots }];
      }),
    );
  }

  // Send a round's distinct requests a page at a time and keep their answers. A binary source-file answer serves its
  // round only, so it comes back apart: the client's source-file cache owns the file past the round.
  #send(distinct: readonly (readonly [string, Request])[]): ReadonlyMap<string, unknown> {
    const unkept: Map<string, unknown> = new Map();
    for (const start of pageStarts(distinct.length)) {
      const page = distinct.slice(start, start + BATCH);
      const sent = performance.now();
      const answers = this.#api.batch(...page.map(([, request]) => ask(request)));
      this.#compilerMs += performance.now() - sent;
      this.onTick?.();
      for (const [at, [key, request]] of page.entries()) {
        ("method" in request && BINARY_ANSWERS.has(request.method) ? unkept : this.#answers).set(key, answers[at]);
      }
    }
    return unkept;
  }

  /** Run request generators together, keeping their order: each round settles one hop of every generator, its
   *  distinct requests sent in pages of {@link BATCH}, so a batch costs the rounds of its deepest chain however many
   *  generators it holds.
   *  @throws When a request generator runs a batch of its own: the outer round's answers would be read around it. */
  batch<T>(requests: readonly APIRequestGenerator<T>[]): T[] {
    if (this.#settling) {
      throw new Error("NativeWorld.batch ran inside a request generator: ask through yield, or settle the data before the batch");
    }
    const began = performance.now();
    const results = this.#settle(requests, null);
    this.#stats.batches += 1;
    this.#stats.ms += performance.now() - began;
    return results;
  }

  /** {@link NativeWorld.batch} over shares of independent work, such as one generator per scan: every share steps
   *  beside the others, so asks of different shares cross in one round, and each share's own asks are counted apart.
   *  The answer memo is dropped past `releasePast` answers after each round in which a share finished, as no later
   *  round of a finished share reads it again.
   *  @throws When a request generator runs a batch of its own, as {@link NativeWorld.batch} does. */
  batchShares<T>(shares: readonly APIRequestGenerator<T>[], releasePast: number): { readonly results: T[]; readonly costs: readonly ShareCost[] } {
    if (this.#settling) {
      throw new Error("NativeWorld.batchShares ran inside a request generator: ask through yield, or settle the data before the batch");
    }
    const began = performance.now();
    const tallies = shares.map((): ShareTally => ({ steps: 0, requests: 0, sent: 0, memoHits: 0, ms: 0, serverMs: 0, filesFetched: 0, nodesFetched: 0 }));
    const results = this.#settle(shares, { tallies, began, releasePast, finished: false });
    this.#stats.batches += 1;
    this.#stats.ms += performance.now() - began;
    return { results, costs: tallies };
  }

  // Every query is pure in one snapshot, so each distinct request crosses to the compiler once until releaseAnswers:
  // later asks and same-round repeats share its answer. `API.batch` itself only deduplicates `initialize`.
  #settle<T>(generators: readonly APIRequestGenerator<T>[], shares: Shares | null): T[] {
    this.#settling = true;
    try {
      return this.#rounds(generators, shares);
    } finally {
      this.#settling = false;
    }
  }

  #memoHit(shares: Shares | null, share: number): void {
    this.#stats.memoHits += 1;
    const tally = shares?.tallies[share];
    if (tally !== undefined) {
      tally.memoHits += 1;
    }
  }

  // Each share's part of a round: its steps, its distinct requests and the pages that carried them. Returns the tallies
  // of the shares that asked in the round.
  #tallyRound(shares: Shares, round: readonly Pending[], distinct: readonly (readonly [string, Request])[]): readonly ShareTally[] {
    const index = new Map(distinct.map(([key], at) => [key, at]));
    const asking: ShareTally[] = [];
    for (const [share, asked] of Map.groupBy(
      round.filter((pending) => pending.share !== NO_SHARE),
      ({ share: owner }) => owner,
    )) {
      const tally = shares.tallies[share];
      if (tally === undefined) {
        continue;
      }
      const keys = new Set(asked.map(({ key }) => key));
      tally.steps += 1;
      tally.sent += keys.size;
      tally.memoHits += asked.length - keys.size;
      tally.requests += new Set([...keys].map((key) => Math.floor((index.get(key) ?? 0) / BATCH))).size;
      asking.push(tally);
    }
    return asking;
  }

  // The shares that ask in a round, tallied, with every compiler's totals before it when the world is timed.
  #measureRound(shares: Shares | null, round: readonly Pending[], distinct: readonly (readonly [string, Request])[]): MeasuredRound {
    const asking = shares === null ? [] : this.#tallyRound(shares, round, distinct);
    return { asking, before: asking.length > 0 && this.#timed ? this.timing() : null };
  }

  // The compiler time and fetches of one round, from its send through the steps it resumed, added to every share that
  // asked in it. Every compiler counts: a step that opens a program beside this one fetches that program's tree.
  #tallyFetches({ asking, before }: MeasuredRound): void {
    if (before === null) {
      return;
    }
    const after = this.timing();
    for (const tally of asking) {
      tally.serverMs += after.serverTimeMs - before.serverTimeMs;
      tally.filesFetched += after.sourceFilesFetched - before.sourceFilesFetched;
      tally.nodesFetched += after.nodesFetched - before.nodesFetched;
    }
  }

  #rounds<T>(generators: readonly APIRequestGenerator<T>[], shares: Shares | null): T[] {
    // each flight in the air by its generator, with the joins waiting for it to land
    const flights = new Map<APIRequestGenerator, Parked[]>();
    // every generator started and not yet finished, in the order each started
    const live = new Set<APIRequestGenerator>();
    try {
      const results = this.#roundsOf(generators, shares, { flights, live });
      if (flights.size > 0) {
        throw new Error("NativeWorld.batch: a flight joined itself, directly or through another flight, so it can never land");
      }
      return results;
    } catch (error) {
      // a flight still in the air lands with the batch's throw, so a later join throws it and never resumes a dead walk
      for (const flight of flights.keys()) {
        FLIGHTS.get(flight)?.fail(error);
      }
      this.#abandon(live);
      throw error;
    }
  }

  // Every generator a throwing batch leaves is returned, the last started first, so a child ends before the parent that
  // started it and each one's `using` and `finally` cleanup runs, closing any compiler it opened. A cleanup that throws
  // is logged, never thrown: thrown out of `using` it would bury the batch's own error as a SuppressedError.
  #abandon(live: ReadonlySet<APIRequestGenerator>): void {
    for (const generator of [...live].reverse()) {
      try {
        generator.return(undefined);
      } catch (error) {
        this.onCleanupFailure(`an abandoned request generator did not clean up after its batch threw: ${errorMessage(error)}`);
      }
    }
  }

  #roundsOf<T>(
    generators: readonly APIRequestGenerator<T>[],
    shares: Shares | null,
    { flights, live }: { readonly flights: Map<APIRequestGenerator, Parked[]>; readonly live: Set<APIRequestGenerator> },
  ): T[] {
    const results: T[] = [];
    let waiting: Pending[] = [];
    // the first join flies the flight under its own share; every join resumes, in join order, when it lands
    const join = (flight: APIRequestGenerator, parked: Parked): void => {
      if (!FLIGHTS.has(flight)) {
        throw new Error("NativeWorld.batch: a deferred request runs only as a Flight's join");
      }
      const joined = flights.get(flight);
      if (joined !== undefined) {
        joined.push(parked);
        return;
      }
      const joins = [parked];
      flights.set(flight, joins);
      const landing = (): void => {
        flights.delete(flight);
        for (const each of joins) {
          run(each.generator, each.finish, undefined, each.share);
        }
      };
      run(flight, landing, undefined, parked.share);
    };
    const run = (generator: APIRequestGenerator, finish: (value: unknown) => void, first: unknown, share: number): void => {
      live.add(generator);
      let step = generator.next(first);
      while (step.done !== true) {
        this.#tick();
        const request = step.value;
        if (isJoin(request)) {
          join(request.deferred, { generator, finish, share });
          return;
        }
        if (isAll(request)) {
          const settled = allNow({ generator, finish, share }, request.generators as readonly APIRequestGenerator[]);
          if (settled === undefined) {
            return;
          }
          step = generator.next(settled);
          continue;
        }
        const key = requestKey(request);
        if (!this.#answers.has(key)) {
          waiting.push({ generator, finish, key, request, share });
          return;
        }
        this.#memoHit(shares, share);
        step = generator.next(this.#answers.get(key));
      }
      live.delete(generator);
      finish(step.value);
    };
    // An `all` whose children settle without a round trip resumes its asker in the asker's loop, not inside the last
    // child's frame: a generator that asks thousands of memo-hit `all`s in a row would otherwise nest frames per ask.
    const allNow = (asker: Parked, children: readonly APIRequestGenerator[]): readonly unknown[] | undefined => {
      let joining = true;
      let settled: readonly unknown[] | undefined;
      joined(
        children,
        (answers) => {
          if (joining) {
            settled = answers;
          } else {
            run(asker.generator, asker.finish, answers, asker.share);
          }
        },
        asker.share,
      );
      joining = false;
      return settled;
    };
    const joined = (children: readonly APIRequestGenerator[], finish: (answers: readonly unknown[]) => void, share: number): void => {
      const answers: unknown[] = [];
      let left = children.length;
      const landing =
        (at: number) =>
        (value: unknown): void => {
          answers[at] = value;
          left -= 1;
          if (left === 0) {
            finish(answers);
          }
        };
      if (left === 0) {
        finish(answers);
      }
      for (const [at, child] of children.entries()) {
        run(child, landing(at), undefined, share);
      }
    };
    // a loop, not a spread: a whole-tree batch holds more answers than V8 takes as call arguments
    const landed = (answers: readonly unknown[]): void => {
      for (const answer of answers as readonly T[]) {
        results.push(answer);
      }
    };
    if (shares === null) {
      joined(generators, landed, NO_SHARE);
    } else {
      // each share runs as its own child, so every request it asks, through any `all`, carries its index
      const answers: unknown[] = [];
      let left = generators.length;
      const finishing =
        (share: number) =>
        (value: unknown): void => {
          answers[share] = value;
          const tally = shares.tallies[share];
          if (tally !== undefined) {
            tally.ms = performance.now() - shares.began;
          }
          shares.finished = true;
          left -= 1;
          if (left === 0) {
            landed(answers);
          }
        };
      for (const [share, generator] of generators.entries()) {
        run(generator, finishing(share), undefined, share);
      }
    }
    while (waiting.length > 0) {
      const round = waiting;
      waiting = [];
      const distinct = [...new Map(round.map(({ key, request }) => [key, request]))];
      this.#stats.rounds += 1;
      this.#stats.sent += distinct.length;
      this.#stats.memoHits += round.length - distinct.length;
      const measured = this.#measureRound(shares, round, distinct);
      const unkept = this.#send(distinct);
      for (const { generator, finish, key, share } of round) {
        run(generator, finish, unkept.has(key) ? unkept.get(key) : this.#answers.get(key), share);
      }
      this.#tallyFetches(measured);
      if (shares !== null) {
        this.#releaseFinished(shares);
      }
    }
    return results;
  }

  // Every TICK_STEPS generator steps, the run's heartbeat may beat: a step count, since a clock read per step would cost
  // more than most steps.
  #tick(): void {
    this.#steps += 1;
    if (this.#steps % TICK_STEPS === 0) {
      this.onTick?.();
    }
  }

  /** Drop every remembered answer once there are more than `limit` of them. */
  releaseAnswersPast(limit: number): void {
    if (this.#answers.size > limit) {
      this.releaseAnswers();
    }
  }

  /** Drop every remembered answer. A whole-program walk calls this as it moves on from a file: each answer holds the
   *  compiler's decoded response, and a walk's answers kept for the world's life outgrow the walk's own facts many times
   *  over. The facts a later file needs again live in the callers' id-keyed tables; a repeat ask crosses again. */
  releaseAnswers(): void {
    if (this.#settling) {
      throw new Error("NativeWorld.releaseAnswers ran inside a request generator: the round in flight reads its answers back");
    }
    this.#clearAnswers();
  }

  // A finished share reads no answer again; every share still running asks its next round fresh or from the memo.
  #releaseFinished(shares: Shares): void {
    if (shares.finished && this.#answers.size > shares.releasePast) {
      this.#clearAnswers();
    }
    shares.finished = false;
  }

  #clearAnswers(): void {
    this.#answers.clear();
    for (const table of this.#tables) {
      table.clear();
    }
  }

  /** A table of answers that lives as long as the answer memo: {@link NativeWorld.releaseAnswers} clears it. */
  answerTable<K, V>(): Map<K, V> {
    const table = new Map<K, V>();
    this.#tables.push(table);
    return table;
  }

  /** A symbol's type, asked once until {@link NativeWorld.releaseAnswers}. */
  *typeOfSymbolOf(symbol: NativeSymbol): APIRequestGenerator<Type> {
    const known = this.#symbolTypes.get(symbol);
    if (known !== undefined) {
      return known;
    }
    const type = yield* this.checker.getTypeOfSymbol.gen(symbol);
    this.#symbolTypes.set(symbol, type);
    return type;
  }

  /** A type's properties, asked once until {@link NativeWorld.releaseAnswers}. */
  *propertiesOfTypeOf(type: Type): APIRequestGenerator<readonly NativeSymbol[]> {
    const known = this.#typeProperties.get(type);
    if (known !== undefined) {
      return known;
    }
    const properties = yield* this.checker.getPropertiesOfType.gen(type);
    this.#typeProperties.set(type, properties);
    return properties;
  }

  /** A global type by its name (`Object`, `Function`), or undefined when the program declares none. */
  *globalTypeOf(name: string): APIRequestGenerator<Type | undefined> {
    const symbol = yield* this.checker.resolveName.gen(name, SymbolFlags.Type, undefined, false);
    return symbol === undefined ? undefined : yield* this.checker.getDeclaredTypeOfSymbol.gen(symbol);
  }

  /** {@link propertyNamed} asked once per type and name until {@link NativeWorld.releaseAnswers}; a missing member is
   *  kept too. */
  *propertyNamedOf(type: Type, name: string): APIRequestGenerator<NativeSymbol | undefined> {
    const named = this.#namedProperties.getOrInsertComputed(type, () => new Map<string, NativeSymbol | undefined>());
    if (named.has(name)) {
      return named.get(name);
    }
    const property = isSymbolMemberName(name)
      ? (yield* this.propertiesOfTypeOf(type)).find((member) => member.name === name)
      : yield* this.checker.getPropertyOfType.gen(type, name);
    named.set(name, property);
    return property;
  }

  /** The symbol at each node, an import alias followed to the symbol it names. Each chunk of nodes is one wire request
   *  (`getSymbolsAtLocations`), not one request per node. */
  symbolsAt(nodes: readonly Node[]): (NativeSymbol | undefined)[] {
    const foreign = nodes.filter((node) => !isRemoteNode(node));
    if (foreign.length > 0) {
      throw new Error(
        `getSymbolAtLocation: ${String(foreign.length)} of ${String(nodes.length)} nodes are not from the program's tree:\n${foreign.map((node) => `  ${nodePlace(node)}`).join("\n")}`,
      );
    }
    try {
      return this.#unalias(this.batch(chunked(nodes).map((chunk) => this.checker.getSymbolAtLocation.gen(chunk))).flat());
    } catch (error) {
      throw new Error(`getSymbolAtLocation over ${String(nodes.length)} nodes failed; the first is ${nodes[0] === undefined ? "none" : nodePlace(nodes[0])}`, {
        cause: error,
      });
    }
  }

  /** The value symbol each shorthand property assignment's name reads. */
  shorthandValues(nodes: readonly Node[]): (NativeSymbol | undefined)[] {
    return this.#unalias(this.batch(nodes.map((node) => this.checker.getShorthandAssignmentValueSymbol.gen(node))));
  }

  #unalias(found: readonly (NativeSymbol | undefined)[]): (NativeSymbol | undefined)[] {
    return this.batch(found.map((symbol) => aliasTarget(this.checker, symbol)));
  }

  /** The contextual type of each expression. */
  contextualTypes(nodes: readonly Expression[]): (Type | undefined)[] {
    return this.batch(nodes.map((node) => this.checker.getContextualType.gen(node)));
  }

  /** The type at each node, each chunk of nodes in one wire request (`getTypeAtLocations`). */
  typesAt(nodes: readonly Node[]): Type[] {
    return this.batch(chunked(nodes).map((chunk) => this.checker.getTypeAtLocation.gen(chunk))).flat();
  }

  /** Each item with the type at the node it names, in one batch. */
  typedAt<T>(items: readonly T[], nodeOf: (item: T) => Node): { readonly item: T; readonly type: Type }[] {
    const { checker } = this;
    return this.batch(
      items.map(function* (item): APIRequestGenerator<{ readonly item: T; readonly type: Type }> {
        return { item, type: yield* checker.getTypeAtLocation.gen(nodeOf(item)) };
      }),
    );
  }

  /** The package a declaration's file was loaded from as an external library, by its manifest's name; null for a file
   *  of the tree's own. The program decides, so a symlinked dependency and a workspace package are each judged right. */
  *packageOf(handle: NodeHandle): APIRequestGenerator<string | null> {
    const meta = yield* this.program.getSourceFileMetadataByPath.gen(handle.path);
    return meta !== undefined && fromLibrary(meta, this.#workspace) ? packageNameOf(meta.packageJsonDirectory) : null;
  }

  /** Whether a declaration's file is one the compiler supplies, `lib.dom.d.ts` and the rest of the standard library. */
  *isDefaultLibrary(handle: NodeHandle): APIRequestGenerator<boolean> {
    const meta = yield* this.program.getSourceFileMetadataByPath.gen(handle.path);
    return meta?.isDefaultLibrary === true;
  }

  /** The package a program file is a library of, by the rule ownSources keeps the tree's own files by: a default library
   *  (named {@link DEFAULT_LIBRARY}) or an external package outside the workspace. Null for a file of the tree's own. */
  *libraryOf(fileName: string): APIRequestGenerator<string | null> {
    const meta = yield* this.program.getSourceFileMetadata.gen(fileName);
    if (meta?.isDefaultLibrary === true) {
      return DEFAULT_LIBRARY;
    }
    return meta?.isFromExternalLibrary === true && !this.#workspace.has(meta.packageJsonDirectory)
      ? (packageNameOf(meta.packageJsonDirectory) ?? meta.packageJsonDirectory)
      : null;
  }

  /** For each list of declarations, whether one of them was loaded from the package `name`. */
  fromPackage(declarations: readonly (readonly NodeHandle[])[], name: string): boolean[] {
    return this.batch(declarations.map((handles) => this.#anyFrom(handles, name)));
  }

  /** {@link NativeWorld.fromPackage} inside a request generator. */
  *fromPackageOf(declarations: readonly (readonly NodeHandle[])[], name: string): APIRequestGenerator<boolean[]> {
    const found: boolean[] = [];
    for (const page of chunked(declarations)) {
      found.push(...(yield* all(...page.map((handles) => this.#anyFrom(handles, name)))));
    }
    return found;
  }

  *#anyFrom(handles: readonly NodeHandle[], name: string): APIRequestGenerator<boolean> {
    const packages = yield* all(...handles.map((handle) => this.packageOf(handle)));
    return packages.includes(name);
  }

  /** The repository-relative file a declaration lives in, or null for one outside the world's sources. */
  fileOf(handle: NodeHandle): string | null {
    return this.#fileOfPath.get(handle.path) ?? null;
  }

  /** The repository-relative file of one of the world's parsed files. */
  fileOfSource(source: SourceFile): string {
    return this.#fileOfPath.get(source.path) ?? relative(this.#root, source.fileName);
  }

  /** A parse of each repository-relative file on its own, outside the program, in one batch. Each lease is the
   *  caller's to dispose. */
  parseAlone(files: readonly string[]): RetainedSourceFile[] {
    return this.#api.batch(...files.map((file) => this.#api.createSourceFileFromFile.gen(resolve(this.#root, file))));
  }

  /** Parse each text on its own, outside any program, by its repository-relative file name, and read each parse with
   *  `read` before its lease ends. */
  static readTexts<T>(root: string, texts: ReadonlyMap<string, string>, read: (source: SourceFile) => T): ReadonlyMap<string, T> {
    using api = startAPI({ cwd: root }, PARSE_ALONE);
    const parsed = api.batch(
      ...[...texts].map(function* ([file, text]): APIRequestGenerator<readonly [string, RetainedSourceFile]> {
        return [file, yield* api.createSourceFile.gen(resolve(root, file), text)];
      }),
    );
    try {
      return new Map(parsed.map(([file, lease]) => [file, read(lease.sourceFile)]));
    } finally {
      for (const [, lease] of parsed) {
        lease[Symbol.dispose]();
      }
    }
  }

  /** The program's parse of each repository-relative file it loads, in one batch: a declaration file the world's filter
   *  leaves out of {@link NativeWorld.files} is still the program's. A file the program does not load is skipped. */
  programSources(files: readonly string[]): SourceFile[] {
    return this.batch(files.map((file) => this.program.getSourceFile.gen(resolve(this.#root, file)))).flatMap((source) =>
      source === undefined ? [] : [source],
    );
  }

  /** Whether the world holds the repository-relative file. */
  has(file: string): boolean {
    return this.#sourceOf.has(file);
  }

  /** The world's parse of a repository-relative file, if it holds it. */
  source(file: string): SourceFile | undefined {
    return this.#sourceOf.get(file);
  }

  /** Find-references at a node, one group per symbol it may mean. A computed member name is asked through the
   *  member's own symbol: find-references answers nothing at a `[…]`, and a position inside it means the expression
   *  the brackets hold. */
  *referencedSymbolsOf(node: Node): APIRequestGenerator<ReferencedSymbolEntry[]> {
    if (isComputedPropertyName(node)) {
      return yield* this.#computedReferences(node);
    }
    return yield* this.#languageService.getReferencedSymbolsForNode.gen(node, node.getStart(node.getSourceFile()));
  }

  // TypeScript 7.1 find-references answers nothing for a late-bound member, at its name or at a read of it, so the
  // member's one group is the checker's own per-file references in every file that spells the member's name. Like
  // find-references it sees a read by name (`shape.zqKey`), never one through the constant (`shape[KEY]`), and it
  // leaves out the declaration. A member whose name no source spells, a unique symbol's, has no references.
  *#computedReferences(name: ComputedPropertyName): APIRequestGenerator<ReferencedSymbolEntry[]> {
    const member = yield* this.checker.getSymbolAtLocation.gen(name);
    const [definition] = member?.declarations ?? [];
    if (member === undefined || definition === undefined) {
      return [];
    }
    const spelling = [...this.#sourceOf].filter(([, source]) => source.text.includes(member.name)).map(([file]) => resolve(this.#root, file));
    const found = yield* all(...spelling.map((file) => this.checker.getReferencesToSymbolInFile.gen(file, member)));
    return [{ definition, symbol: member, references: found.flat() }];
  }

  /** Every reference to a function of ours but its declaration's own name, each with the call it is the callee of. A
   *  function a variable or a property holds is called through that holder. */
  *callUsagesOf(fn: Node): APIRequestGenerator<readonly CallUsage[]> {
    const key = nodeKey(fn);
    const known = this.#usages.get(key);
    if (known !== undefined) {
      return known;
    }
    const target = (isArrowFunction(fn) || isFunctionExpression(fn)) && (isVariableDeclaration(fn.parent) || isPropertyAssignment(fn.parent)) ? fn.parent : fn;
    const usages = yield* this.signatureUsage(target);
    const names = yield* all(...usages.map((usage) => usage.name.resolve.gen()));
    const called = usages.flatMap((usage, at) => (usage.call === undefined ? [] : [{ at, handle: usage.call }]));
    const resolved = yield* all(...called.map(({ handle }) => handle.resolve.gen()));
    const calls = new Map(called.map(({ at }, y) => [at, resolved[y]]));
    // the declaration's own name is listed among its usages; it hands the function nothing
    const found = names.flatMap((name, at) => {
      const call = calls.get(at);
      return name === undefined || (call === undefined && sameNode(name.parent, target)) ? [] : [{ name, call }];
    });
    this.#usages.set(key, found);
    return found;
  }

  /** Every reference to the function a declaration names, each with the call that invokes it when one does. */
  *signatureUsage(declaration: Node): APIRequestGenerator<SignatureUsage[]> {
    return yield* this.#languageService.getSignatureUsage.gen(declaration);
  }

  /** A node's site in one of the world's files. */
  siteOf(node: Node): Site {
    const source = node.getSourceFile();
    return { file: this.#fileOfPath.get(source.path) ?? relative(this.#root, source.fileName), position: node.getStart(source) };
  }

  [Symbol.dispose](): void {
    // the totals fold into the opener before the compiler goes, while its timing can still be read
    try {
      this.#opener?.foldClosed(this);
    } finally {
      this.#api[Symbol.dispose]();
    }
  }

  /** Keep what `world`, opened beside this one, did as it closes. */
  private foldClosed(world: NativeWorld): void {
    if (!this.#beside.delete(world)) {
      return;
    }
    this.#closed.stats = sumStats([this.#closed.stats, world.stats]);
    this.#closed.compilerMs += world.compilerMs;
    this.#closed.timing = sumTiming([this.#closed.timing, world.timing()]);
  }

  /** The answers to `requests`, asked of the program of a throwaway snapshot where each absolute file in `files` reads
   *  its text, in one batch round; the snapshot is disposed after it.
   *  @remarks The round goes straight to the API, never through {@link NativeWorld.batch}: its answer memo keys a request
   *  without its snapshot, so a throwaway program's question would get the world's own answer back. */
  trial<T>(
    files: Readonly<Record<string, string>>,
    requests: (program: Program) => readonly APIRequestGenerator<T>[],
    time: <R>(step: TrialStep, work: () => R) => R = (_, work) => work(),
  ): { readonly answers: T[]; readonly projects: readonly ProjectId[] } {
    using held = new DisposableStack();
    // Only the merged project is built: `true` asks a program of every project the snapshot holds, and an edited
    // file's own nearest tsconfig can open one more.
    const snapshot = held.adopt(
      time("snapshot", () => this.#snapshot.update({ fileSystem: { kind: "layer", files }, ensurePrograms: [this.#project] })),
      (made) => made.dispose(),
    );
    const project = snapshot.getProject(this.#project);
    if (project === undefined) {
      throw new Error(`${this.config}: the throwaway snapshot holds no project`);
    }
    const { program } = project;
    return { answers: time("diagnostics", () => this.#api.batch(...requests(program))), projects: snapshot.getProjects().map(({ id }) => id) };
  }
}

/** Each world's home files: every file once, in the first world that names it as a root, else the first that holds it.
 *  A site's answer is the same in every world that holds its file, so its home alone is asked. */
export function homeFiles(configs: readonly string[], lists: ReadonlyMap<string, WorldFiles>): ReadonlyMap<string, ReadonlySet<string>> {
  const home = new Map<string, string>();
  for (const pick of [(files: WorldFiles): ReadonlySet<string> => files.roots, (files: WorldFiles): ReadonlySet<string> => files.held]) {
    for (const config of configs) {
      for (const file of pick(lists.get(config) as WorldFiles)) {
        home.getOrInsert(file, config);
      }
    }
  }
  const homes = new Map<string, Set<string>>(configs.map((config) => [config, new Set()]));
  for (const [file, config] of home) {
    homes.get(config)?.add(file);
  }
  return homes;
}

/** A union's member types, or the type itself. */
export function* constituents(type: Type): APIRequestGenerator<readonly Type[]> {
  return type.isUnionType() ? yield* type.getTypes.gen() : [type];
}

const SYMBOL_MEMBER_PREFIX = "__@";

/** The checker's name for a member declared under a unique symbol: `__@` and the symbol's name and id. The API reports
 *  that name but `getPropertyOfType` finds no member by it, so a lookup lists the members and matches the name
 *  ({@link isSymbolMemberName}). */
export const symbolMemberName = (symbol: NativeSymbol): string => `${SYMBOL_MEMBER_PREFIX}${symbol.name}@${String(symbol.id)}`;

/** Whether a member name is the checker's spelling of a unique symbol key, as {@link symbolMemberName} builds it. */
const isSymbolMemberName = (name: string): boolean => name.startsWith(SYMBOL_MEMBER_PREFIX);

/** A type's member by the name the checker reports for it: `getPropertyOfType`, else, for a unique symbol's name, which
 *  that request cannot find, the listed member of that name. */
export function* propertyNamed(checker: Checker, type: Type, name: string): APIRequestGenerator<NativeSymbol | undefined> {
  if (!isSymbolMemberName(name)) {
    return yield* checker.getPropertyOfType.gen(type, name);
  }
  return (yield* checker.getPropertiesOfType.gen(type)).find((member) => member.name === name);
}

/** The properties named `name` on `type`, one per union member when the type is a union, each by {@link propertyNamed}. */
export function* propertiesNamed(checker: Checker, type: Type, name: string): APIRequestGenerator<(NativeSymbol | undefined)[]> {
  const members = yield* constituents(type);
  return yield* all(...members.map((member) => propertyNamed(checker, member, name)));
}

/** The properties named `name` on a slot type: the whole type's, else each union arm's. */
export function* slotProperties(checker: Checker, type: Type, name: string): APIRequestGenerator<readonly NativeSymbol[]> {
  const whole = yield* propertyNamed(checker, type, name);
  if (whole !== undefined || !type.isUnionType()) {
    return whole === undefined ? [] : [whole];
  }
  return (yield* propertiesNamed(checker, type, name)).filter((property) => property !== undefined);
}

/** The keys a symbol's declarations go by: one occurrence counts toward every declaration it resolves to. */
export function declarationKeys(symbol: NativeSymbol): readonly string[] {
  return symbol.declarations.map((handle) => `${handle.path}#${handle.index}`);
}

/** A name in a property position: an identifier or a plain string key. */
export type PropertyName = Identifier | StringLiteral | NoSubstitutionTemplateLiteral;

export const isPropertyName = (node: Node): node is PropertyName => isIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);

/** A function a declaration, an expression, an arrow or a method spells: its parameters and its body. */
export type FunctionLike = ArrowFunction | FunctionExpression | FunctionDeclaration | MethodDeclaration;

export const isFunctionLike = (node: Node): node is FunctionLike =>
  isFunctionDeclaration(node) || isFunctionExpression(node) || isArrowFunction(node) || isMethodDeclaration(node);

// A node whose body's `return`s are its own, never the function around it.
const ownsReturns = (node: Node): boolean =>
  isFunctionLike(node) ||
  isGetAccessorDeclaration(node) ||
  isSetAccessorDeclaration(node) ||
  isConstructorDeclaration(node) ||
  isClassDeclaration(node) ||
  isClassExpression(node);

/** The values a function gives back: an arrow's expression body, else each `return` of its own body. A nested function's,
 *  accessor's, constructor's or class's returns are its own. A node with no body returns nothing. */
export function returnsOf(fn: Node): readonly Expression[] {
  const body = isFunctionLike(fn) || isGetAccessorDeclaration(fn) || isSetAccessorDeclaration(fn) || isConstructorDeclaration(fn) ? fn.body : undefined;
  if (body !== undefined && !isBlock(body)) {
    return [body];
  }
  const found: Expression[] = [];
  walkNodes(body === undefined ? [] : childrenOf(body), (node) => {
    if (isReturnStatement(node) && node.expression !== undefined) {
      found.push(node.expression);
    }
    return !ownsReturns(node);
  });
  return found;
}

/** Remote nodes are materialised per request, so two wrappers of one node compare by span, kind and file, never by
 *  identity. */
export const sameNode = (a: Node | undefined, b: Node | undefined): boolean =>
  a !== undefined && b !== undefined && a.pos === b.pos && a.end === b.end && a.kind === b.kind && a.getSourceFile().fileName === b.getSourceFile().fileName;

/** The key a walk records a node under: the file, span and kind {@link sameNode} compares. */
export const nodeKey = (node: Node): string => `${node.getSourceFile().fileName}:${String(node.pos)}:${String(node.end)}:${String(node.kind)}`;

/** The editor line, from 1, a node's own text starts on. */
export const lineOf = (node: Node): number => {
  const source = node.getSourceFile();
  return editorLineOf(source, node.getStart(source));
};

/** Each node under each of `roots`, parents first; the roots themselves are not visited. */
export function eachDescendant(roots: readonly Node[], visit: (node: Node) => void): void {
  walkNodes(
    roots.flatMap((root) => childrenOf(root)),
    (node) => {
      visit(node);
      return true;
    },
  );
}

/** Every other identifier spelled as `name` in its enclosing function or file. Text alone does not make one the same
 *  binding, since a nested scope may reuse the name: the caller keeps those whose symbol is the binding's. */
export function sameTextIn(name: Identifier): readonly Identifier[] {
  let scope: Node = name.parent;
  while (!(isFunctionLike(scope) || isSourceFile(scope))) {
    scope = scope.parent;
  }
  const found: Identifier[] = [];
  eachDescendant([scope], (node) => {
    if (isIdentifier(node) && node.text === name.text && !sameNode(node, name)) {
      found.push(node);
    }
  });
  return found;
}

/** Whether `node` is the name a member declares: an object literal key or shorthand, a method, a property or an accessor. */
export const isNamedMember = (parent: Node, node: Node): boolean =>
  (isPropertyAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isMethodDeclaration(parent) ||
    isPropertyDeclaration(parent) ||
    isGetAccessorDeclaration(parent) ||
    isSetAccessorDeclaration(parent)) &&
  parent.name === node;

/** The package of Node's own types, whose ambient modules declare Node's platform. */
export const NODE_TYPES = "@types/node";
// The platform's own declarations: the compiler's default library and Node's types, whose fetch is undici's.
const PLATFORM_PACKAGES: ReadonlySet<string> = new Set([NODE_TYPES, "undici-types"]);
const NODE_MODULE_PREFIX = "node:";

/** Whether a declaration is the platform's: the compiler's default library or Node's types. */
export function* isPlatform(world: NativeWorld, handle: NodeHandle): APIRequestGenerator<boolean> {
  if (yield* world.isDefaultLibrary(handle)) {
    return true;
  }
  const pkg = yield* world.packageOf(handle);
  return pkg !== null && PLATFORM_PACKAGES.has(pkg);
}

/** Where a library declaration sits: the class or interface that holds it (or is it), and the ambient module around
 *  it with `node:` dropped, so `node:crypto` and `crypto` are one module. */
export function declarationHome(node: Node): { readonly container: string | null; readonly module: string | null } {
  let container: string | null = null;
  let module: string | null = null;
  for (let at = node; module === null && !isSourceFile(at); at = at.parent) {
    if (container === null && (isClassDeclaration(at) || isInterfaceDeclaration(at))) {
      container = at.name?.text ?? null;
    }
    if (isModuleDeclaration(at) && isStringLiteral(at.name)) {
      module = at.name.text.startsWith(NODE_MODULE_PREFIX) ? at.name.text.slice(NODE_MODULE_PREFIX.length) : at.name.text;
    }
  }
  return { container, module };
}

/** A platform member a symbol resolves to: its name, the class or interface that declares it (null for a global
 *  function or variable) and its ambient module. Null when no declaration is the platform's, as a local of the same
 *  name is not. */
export interface PlatformMember {
  readonly name: string;
  readonly container: string | null;
  readonly module: string | null;
}

export function* platformMember(world: NativeWorld, symbol: NativeSymbol | undefined): APIRequestGenerator<PlatformMember | null> {
  for (const handle of symbol?.declarations ?? []) {
    if (yield* isPlatform(world, handle)) {
      const declaration = yield* handle.resolve.gen();
      if (declaration !== undefined && symbol !== undefined) {
        return { name: symbol.name, ...declarationHome(declaration) };
      }
    }
  }
  return null;
}

/** The one alias follow of the unwired scans: an alias's whole chain to the symbol it finally names (getAliasedSymbol
 *  follows every hop), any other symbol itself. An import nothing resolves names no symbol, never the checker's
 *  `unknown` placeholder. */
export function* aliasTarget(checker: Checker, symbol: NativeSymbol | undefined): APIRequestGenerator<NativeSymbol | undefined> {
  if (symbol === undefined || !hasFlag(symbol.flags, SymbolFlags.Alias)) {
    return symbol;
  }
  const target = yield* checker.getAliasedSymbol.gen(symbol);
  return (yield* checker.isUnknownSymbol.gen(target)) ? undefined : target;
}

/** The symbol a name resolves to, through an import alias to what it imports. */
export function* resolvedSymbol(world: NativeWorld, node: Node): APIRequestGenerator<NativeSymbol | undefined> {
  return yield* aliasTarget(world.checker, yield* world.checker.getSymbolAtLocation.gen(node));
}

/** Whether a call's callee is the platform member `container.name` (a global function when `container` is null). */
export function* callsPlatform(world: NativeWorld, callee: Node, container: string | null, name: string): APIRequestGenerator<boolean> {
  const target = isPropertyAccessExpression(callee) ? callee.name : callee;
  if (!isIdentifier(target)) {
    return false;
  }
  const member = yield* platformMember(world, yield* resolvedSymbol(world, target));
  return member !== null && member.container === container && member.name === name;
}
