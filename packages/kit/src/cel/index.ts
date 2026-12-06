// kit/cel — the CEL expression seam. A THIN wrapper over `@marcbachmann/cel-js` so the dependency is
// pinned in ONE home (swap the lib here, nowhere else) and the evaluator stays isomorphic — the client
// rule-editor validates predicates with the exact same code the server dispatch uses. Two roles compose
// over one evaluator: automation rule predicates and the `{{expr::…}}` macro (kit/macro).
//
// THE RUNAWAY BOUND IS A COST METER, WITH A DEADLINE BEHIND IT, NOT THE SOURCE CAP. The ≤ 2 KiB parse cap bounds the
// program, not its run: a comprehension nested in a comprehension multiplies by the list length per level, `split`
// builds a list from any string, and `cel.bind` doubles a value per level. So every evaluation spends a `CelMeter`: each AST node evaluated
// costs {@link NODE_COST}, and each value a node produces or reads costs its DEEP cost: its string and bytes code units
// over {@link CODE_UNITS_PER_UNIT}, its list elements and map entries over {@link MEMBERS_PER_UNIT}, and
// {@link CONTAINER_COST} per list or map, at every depth. Past the limit the evaluation throws a `CelEvalError` coded
// `cel_cost_exceeded`, the refusal every caller already catches. The meter is the primary, deterministic bound. The
// second is {@link CEL_EVAL_DEADLINE_MS} of evaluation time per meter, read from its clock every
// {@link CLOCK_READ_UNITS} units: pricing cannot foresee every native cost, and the deadline refuses with the same code
// what it misses. A refusal is never absorbed: `exists`, `all`, `||` and `&&` let it through, so it ends the evaluation.
//
// WHAT THAT BOUNDS: every lib operation does work linear in the deep cost of its operands (equality, `in`, `+`, `split`,
// `json()`, the result's copy) or constant work, and each operand was charged as the node that read it returned. So
// the evaluation's time and memory are linear in what it spends, whatever the program's shape. Deep, not top-level:
// `cel.bind(x, [x, x], …)` repeated d times shares one list per level, and every walk of it visits 2^d leaves. A code
// unit costs less than a member because a native string scan is far cheaper per unit than a member walk. The one value
// left uncharged is a read that a select reads one member of (`pathSteps`): the member it returns is charged. The lib
// paths that do not fit the rule are handled here: `string.matches` and `duration(string)` run native backtracking
// RegExps, a string search compares its needle at each receiver position (`SEARCH_WIDTH`), a code-point count or a
// two-byte case change walks its receiver slowly (`SCAN_WIDTH`), a time-zone conversion builds an `Intl` formatter per
// call (`TIME_ZONE_METHODS`), a thrown error builds a stack trace (`ERROR_COST`), and a comprehension's accumulator is
// the same array at every step (`isAccumulator`). A caller that runs many evaluations for one request passes one meter
// to all of them, so their sum is bounded too (the macro engine's render, the chat assembly's turn, a Smart pick's
// roster lines).
//
// `string.matches` never reaches the lib's handler: the meter intercepts the call and runs `./linear-match.ts`, which
// charges its own work. The `node:vm` timeout the server's regex scripts run under cannot help here: kit is
// isomorphic, and one sync thread cannot interrupt a native RegExp.
//
// TRAP (the lib's internals): every program is parsed as the argument of a kit-owned root macro, whose `evaluate`
// hook is handed the evaluator of this module's own Environment. The meter shadows that evaluator's `run`, the
// method cel-js documents for custom macros, and relies on cel-js 8.0.0 dispatching every child evaluation through it.
// The catalog pins cel-js exact for this reason, and `tests/kit/cel/evaluation-bound.test.ts` fails on a bump that
// breaks it.

import type { ASTNode } from "@marcbachmann/cel-js";
import { Environment, EvaluationError, ParseError } from "@marcbachmann/cel-js";
import { DomainOperationError } from "#errors";
import { isPrimitive } from "#guards";
import { linearMatches, PatternRefusal } from "./linear-match.ts";

// The source-length cap. Bytes, not chars — a multi-byte predicate can't sneak past a char cap.
const CEL_MAX_SOURCE_BYTES = 2048;

// What one AST node evaluation costs, how many list elements or map entries cost one unit, and how many string or
// bytes code units do. The limit is a calibration: 1,000,000 units took at most about 150 ms in the costliest shapes
// measured (a loop of absorbed errors, a time-zone conversion in a loop, a list doubled through `cel.bind`; a wide
// `json()` map read up to about 230 ms on a cold first run) and 10 to 90 ms in the rest (deep equality over JSON, a
// dense regex walk, nested empty repeats, a node walk, a split in a loop, a string search, a code-point count, a case
// change), while a real predicate or macro spends tens to thousands, a 30-keyword `contains` over a 100,000-character
// reply about a fifth, and a two-deep comprehension over 350 elements more than half. The deadline sits above the
// slowest measured shape, so it refuses only what the pricing misses.
const NODE_COST = 1;
const MEMBERS_PER_UNIT = 8;
// What one list, map or set costs beside its members: sizing it allocates and caches, about a node's work.
const CONTAINER_COST = 1;
const CODE_UNITS_PER_UNIT = 64;
const CEL_EVAL_COST_LIMIT = 1_000_000;

// The second bound: the evaluation time one meter allows, summed over the evaluations that spend it, and how many
// units pass between two reads of its clock. The cost limit is the deterministic bound and comes first; the deadline
// catches a native cost the pricing does not foresee, at the next clock read after it passes.
const CEL_EVAL_DEADLINE_MS = 250;
const CLOCK_READ_UNITS = 1024;

// What a thrown error costs, once per error object. The lib builds each with a source excerpt and a stack trace,
// about 7 microseconds, and `exists`, `all`, `||` and `&&` absorb it and run on. The charge is the cap on that
// absorption: an `exists` or `all` whose elements each throw is refused after about CEL_EVAL_COST_LIMIT / ERROR_COST
// (16,666) errors, so a list-valued binding of that many throwing elements is refused, not walked.
const ERROR_COST = 60;

// The timestamp methods whose one-argument overload converts to a named time zone. The lib builds an `Intl` formatter
// for each call, about 30 microseconds, which the node and value charges price at a few units; so each call is
// charged {@link TIME_ZONE_CALL_COST}, that time at the calibration's costliest rate.
const TIME_ZONE_METHODS: ReadonlySet<string> = new Set([
  "getDate",
  "getDayOfMonth",
  "getDayOfWeek",
  "getDayOfYear",
  "getFullYear",
  "getHours",
  "getMinutes",
  "getMonth",
  "getSeconds",
]);
const TIME_ZONE_CALL_COST = 300;

// The longest string `duration()` parses. The lib parses it with an unanchored backtracking RegExp whose work is
// cubic in the string's length; a real duration such as "1h30m15.5s" is a few characters.
const MAX_DURATION_SOURCE = 64;

// UTF-8 byte length WITHOUT TextEncoder — kit is isomorphic (tsconfig lib=es2025, types=[]), so
// TextEncoder/Buffer are unavailable (the png-card-chunk kit-purity note). encodeURIComponent emits one
// literal char per ASCII byte and a `%XX` triple per other byte, so collapsing each triple to one char
// yields the byte count.
function utf8ByteLength(source: string): number {
  return encodeURIComponent(source).replace(/%[0-9A-F]{2}/g, "_").length;
}

/** A JSON-safe CEL result — scalars, lists, maps. No functions/handles (the activation is data-only). */
export type CelValue = string | number | boolean | null | readonly CelValue[] | { readonly [key: string]: CelValue };

/** The activation object a program evaluates against — a data-only map of named bindings (the caller
 *  supplies the env: vars/choice/global/chat/now/event). Values are `unknown` at this seam; the
 *  domain's cel-env builder is what shapes them. */
export type CelBindings = Record<string, unknown>;

/** The cost budget one or more evaluations spend. `spent` only grows; once it passes `limit`, or the time spent
 *  inside its evaluations passes `deadlineMs` on its `clock`, every evaluation that spends this meter is refused. */
export interface CelMeter {
  spent: number;
  readonly limit: number;
  /** Milliseconds spent inside the evaluations that spent this meter, read from {@link CelMeter.clock}. */
  elapsedMs: number;
  readonly deadlineMs: number;
  /** A monotonic millisecond clock. */
  readonly clock: () => number;
}

// The host's monotonic clock. `performance` is a global in both the browser and Node; kit declares no host types, so
// the one member read here is declared locally.
declare const performance: { readonly now: () => number };

function hostClock(): number {
  return performance.now();
}

/** A fresh meter holding one evaluation's budget.
 *  @param clock - the clock its deadline reads; the host's `performance.now` unless a test injects one. */
export function createCelMeter(clock: () => number = hostClock): CelMeter {
  return { spent: 0, limit: CEL_EVAL_COST_LIMIT, elapsedMs: 0, deadlineMs: CEL_EVAL_DEADLINE_MS, clock };
}

/** A parse-time failure (bad syntax or over the source cap). Returned, never thrown — the caller
 *  (createRule/updateRule, the editor) turns it into a stored-refusal or an inline diagnostic. */
export interface CelParseError {
  readonly kind: "cel-parse-error";
  readonly message: string;
}

/** A compiled, reusable CEL program. Opaque by design — `evaluate` is the captured runner and exposes
 *  NO `@marcbachmann/cel-js` type, so the lib can be swapped without touching any consumer. Call it via
 *  {@link evalCel}, never directly. */
export interface CelProgram {
  readonly kind: "cel-program";
  /** @internal — the captured evaluator; go through evalCel (it meters, normalizes + wraps eval errors). */
  readonly evaluate: (bindings: CelBindings) => unknown;
  /** Every ROOT IDENTIFIER this program reads, in first-seen order — "which named bindings does this
   *  expression need?", answered STATICALLY (no evaluation, no activation).
   *
   *  LAZY BY CONSTRUCTION: the walk runs on the first call and never on `parseCel` itself, because the hot
   *  consumer of `parseCel` is the per-event dispatch predicate evaluation and it asks this of nothing. The
   *  one caller today is an AUTHORING gate (automation's owner-global mint, which refuses a predicate naming
   *  a chat-keyed root on a rule that has no chat), which runs once per stored rule.
   *
   *  WHAT COUNTS AS A ROOT, stated because the answer is what a caller may rely on: every `id` node in the
   *  tree. Member selections (`chat.messageCount`) carry their field as a STRING, not a node, so only `chat`
   *  is reported; function names (`has`, `int`) are strings too, so a builtin is never mistaken for a
   *  binding. The one over-report is a COMPREHENSION variable (`list.all(chat, …)` binds `chat` locally and
   *  would be reported) — deliberately accepted, because every caller is a fail-CLOSED gate for which an
   *  over-report is a refusal to explain rather than a hole to walk through. */
  readonly rootIdentifiers: () => readonly string[];
}

/** Collect every `id` node's name from an AST subtree, in first-seen order, into `out`. Recursive over the
 *  operator's own operand shape — `args` is operator-keyed (`ASTNodeArgsMap`), so the walk reads it
 *  structurally rather than by a per-operator switch this wrapper would have to re-sync with the lib. */
function collectRootIdentifiers(node: unknown, out: string[]): void {
  if (node === null || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectRootIdentifiers(child, out);
    }
    return;
  }
  const op = "op" in node ? node.op : undefined;
  const args = "args" in node ? node.args : undefined;
  if (op === "id") {
    // An `id` node's payload IS the name (a string, never a child node).
    if (typeof args === "string" && !out.includes(args)) {
      out.push(args);
    }
    return;
  }
  // `value` holds a LITERAL (string/number/bytes) — never a child node, and a string literal is not a root.
  if (op === "value") {
    return;
  }
  collectRootIdentifiers(args, out);
}

/** Why an evaluation failed: a runtime fault in the program, or a spent meter. */
export const CEL_EVAL_ERROR_CODES = ["cel_eval_failed", "cel_cost_exceeded"] as const;
export type CelEvalErrorCode = (typeof CEL_EVAL_ERROR_CODES)[number];

/** Thrown by {@link evalCel} on a RUNTIME failure (missing field without `has()`, type mismatch, a spent
 *  {@link CelMeter}). The automation posture: the caller catches this and SKIPS the rule / renders `""` — the turn
 *  is never affected. A kit-local error so `@marcbachmann/cel-js`'s EvaluationError never leaks to catch sites. */
export class CelEvalError extends DomainOperationError {
  override readonly name = "CelEvalError";
  declare readonly code: CelEvalErrorCode;
  constructor(message: string, options?: { readonly cause?: unknown; readonly code?: CelEvalErrorCode }) {
    super(options?.code ?? "cel_eval_failed", message);
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

// One refusal per spent meter, which also marks the meter spent: the absorb guard on `tryEval` knows a refusal by its
// identity, and a refusal for a spent meter is never built twice.
const refusals = new WeakMap<CelMeter, CelEvalError>();

function refusal(meter: CelMeter, message: string): CelEvalError {
  const known = refusals.get(meter);
  if (known !== undefined) {
    return known;
  }
  const refused = new CelEvalError(message, { code: "cel_cost_exceeded" });
  refusals.set(meter, refused);
  return refused;
}

function costExceeded(meter: CelMeter): CelEvalError {
  return refusal(meter, `CEL evaluation exceeded its cost limit of ${meter.limit}`);
}

function deadlinePassed(meter: CelMeter): CelEvalError {
  return refusal(meter, `CEL evaluation exceeded its time limit of ${meter.deadlineMs} ms`);
}

function isSpent(meter: CelMeter): boolean {
  return refusals.has(meter) || meter.spent > meter.limit;
}

function charge(meter: CelMeter, units: number): void {
  meter.spent += units;
  if (meter.spent > meter.limit) {
    throw costExceeded(meter);
  }
  if (active !== null && meter.spent >= active.nextClockRead) {
    readClock(active);
  }
}

// The deadline, read every `CLOCK_READ_UNITS` units: the meter's earlier evaluations plus this one so far.
function readClock(evaluation: ActiveEvaluation): void {
  const { meter } = evaluation;
  evaluation.nextClockRead = meter.spent + CLOCK_READ_UNITS;
  if (meter.elapsedMs + (meter.clock() - evaluation.startedAt) > meter.deadlineMs) {
    throw deadlinePassed(meter);
  }
}

// A container whose deep cost is cached: a list, a map (a `Map`, or the plain object a map literal, a binding or
// `json()` gives), or a set. Anything else is a scalar, priced by `leafCost`.
type Container = readonly unknown[] | Map<unknown, unknown> | Set<unknown> | Readonly<Record<string, unknown>>;

// A container's cached deep cost, and the width it had when sized.
interface SizeEntry {
  readonly width: number;
  readonly size: number;
}

// Deep costs for one evaluation. Its values do not change during the run, except a comprehension's accumulator, which
// only grows by `push`; so a list whose length outgrew its entry is sized again from where the entry stopped. The
// cache dies with the evaluation, because a host may change a binding between two evaluations.
type SizeCache = WeakMap<object, SizeEntry>;

// The entry of a container whose sizing is under way, so a cyclic binding ends the walk instead of reopening it.
const SIZING: SizeEntry = { width: -1, size: 0 };

function isPlainObject(value: object): value is Readonly<Record<string, unknown>> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function asContainer(value: unknown): Container | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  if (Array.isArray(value) || value instanceof Map || value instanceof Set) {
    return value;
  }
  return isPlainObject(value) ? value : null;
}

// A scalar's cost: a string's or bytes' code units. Numbers, booleans, timestamps and durations are fixed-size.
function leafCost(value: unknown): number {
  if (typeof value === "string" || value instanceof Uint8Array) {
    return value.length / CODE_UNITS_PER_UNIT;
  }
  return 0;
}

// An entry is current unless its list has grown since it was sized.
function isCurrent(container: Container, entry: SizeEntry | undefined): entry is SizeEntry {
  return entry !== undefined && (entry === SIZING || !Array.isArray(container) || entry.width === container.length);
}

// One container being sized: its members (a map's or set's values, an object's property values), the next one to add,
// and the cost so far. A map entry counts once: its key is a scalar the program paid for when it built the map.
interface SizeFrame {
  readonly container: Container;
  readonly members: readonly unknown[];
  next: number;
  cost: number;
}

function openFrame(container: Container, cache: SizeCache): SizeFrame {
  const stale = cache.get(container);
  cache.set(container, SIZING);
  if (Array.isArray(container)) {
    // A grown accumulator keeps the cost of the elements it already had.
    return { container, members: container, next: stale?.width ?? 0, cost: stale?.size ?? CONTAINER_COST };
  }
  const members = container instanceof Map || container instanceof Set ? [...container.values()] : Object.values(container);
  return { container, members, next: 0, cost: CONTAINER_COST };
}

// The deep cost of a value: each member's share, plus each member's own deep cost. Every container is sized once and
// cached, so a shared list is sized once however many paths reach it, and the walk is iterative, so a deeply nested
// `json()` result cannot overflow the stack.
function deepCost(value: unknown, cache: SizeCache): number {
  const root = asContainer(value);
  if (root === null) {
    return leafCost(value);
  }
  const entry = cache.get(root);
  if (isCurrent(root, entry)) {
    return entry.size;
  }
  sizeUnsized(root, cache);
  return cache.get(root)?.size ?? 0;
}

function sizeUnsized(root: Container, cache: SizeCache): void {
  const frames = [openFrame(root, cache)];
  for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
    if (frame.next === frame.members.length) {
      frames.pop();
      cache.set(frame.container, { width: frame.members.length, size: frame.cost });
      continue;
    }
    const member = frame.members[frame.next];
    const child = asContainer(member);
    const entry = child === null ? undefined : cache.get(child);
    if (child !== null && !isCurrent(child, entry)) {
      // Sized first; the frame adds it when it comes back to this member.
      frames.push(openFrame(child, cache));
      continue;
    }
    frame.cost += 1 / MEMBERS_PER_UNIT + (entry === undefined ? leafCost(member) : entry.size);
    frame.next += 1;
  }
}

// Whether a value is the accumulator of the comprehension whose step is running. The lib's map and filter steps
// return the one array they push into, so charging it at every step would charge a list once per element it holds,
// quadratic in its length; it is charged once, when the comprehension returns it.
function isAccumulator(value: unknown, ctx: unknown): boolean {
  return typeof value === "object" && value !== null && typeof ctx === "object" && ctx !== null && "accuValue" in ctx && ctx.accuValue === value;
}

// A read the meter does not charge: a variable or a select that is itself the object of a select. The outer select
// reads one member of it, and the member it returns is charged, so a chain such as `event.message.content` is charged
// for `content` alone, not for the whole event once per hop. A computed object (a call, a literal) is still charged:
// its work was done whether or not one member is then read. Each select marks its object as it runs, before the lib
// evaluates the object; the mark is a fact of the program's tree, so it holds for every later run.
const pathSteps = new WeakSet<ASTNode>();

const SELECT_OPS = [".", ".?", "[]", "[?]"] as const;
const SELECT_OP_SET: ReadonlySet<string> = new Set(SELECT_OPS);

type SelectNode = Extract<ASTNode, { readonly op: (typeof SELECT_OPS)[number] }>;

function isSelect(ast: ASTNode): ast is SelectNode {
  return SELECT_OP_SET.has(ast.op);
}

function markPathStep(ast: ASTNode): void {
  if (isSelect(ast)) {
    const [object] = ast.args;
    if (object.op === "id" || isSelect(object)) {
      pathSteps.add(object);
    }
  }
}

// The lib evaluator, as this module calls it: the documented `run(ast, ctx)` of a custom macro's `evaluate` hook.
interface LibEvaluator {
  run: (ast: ASTNode, ctx: unknown) => unknown;
  // Runs a node and returns a thrown error as its value: how `exists`, `all`, `||` and `&&` absorb a step's error.
  tryEval: (ast: ASTNode, ctx: unknown) => unknown;
}

// The lib's own default dialect: an identifier nobody declared is `dyn`.
const celEnvironment = new Environment({ unlistedVariablesAreDyn: true });

// The evaluation in progress: its meter, its deep-size cache, when it started on the meter's clock, and the spend at
// which the clock is next read; null outside one. Evaluation is synchronous, so one slot is enough.
interface ActiveEvaluation {
  readonly meter: CelMeter;
  readonly sizes: SizeCache;
  readonly startedAt: number;
  nextClockRead: number;
}

let active: ActiveEvaluation | null = null;

// The lib's evaluator and its own `run`, captured once when the meter shadows `run`.
interface Lib {
  readonly evaluator: LibEvaluator;
  readonly own: LibEvaluator["run"];
}

let lib: Lib | undefined;

type RcallNode = Extract<ASTNode, { readonly op: "rcall" }>;

// Values already evaluated for nodes the lib is about to run, so an intercepted call's operands run once.
const settled = new Map<ASTNode>();

// Runs the lib's own evaluation of `ast` with the given operand nodes already evaluated.
function runSettled(engine: Lib, ast: ASTNode, ctx: unknown, operands: readonly (readonly [ASTNode, unknown])[]): unknown {
  for (const [node, value] of operands) {
    settled.set(node, value);
  }
  try {
    return engine.own.call(engine.evaluator, ast, ctx);
  } finally {
    for (const [node] of operands) {
      settled.delete(node);
    }
  }
}

// `subject.matches(pattern)`, run on the linear matcher. Values that are not two strings go to the lib, whose overload
// lookup refuses them before its RegExp handler is reached.
function runMatches(engine: Lib, ast: RcallNode, ctx: unknown, meter: CelMeter): unknown {
  const [, receiver, [patternAst]] = ast.args;
  const subject = engine.evaluator.run(receiver, ctx);
  const pattern = patternAst === undefined ? undefined : engine.evaluator.run(patternAst, ctx);
  if (typeof subject !== "string" || typeof pattern !== "string") {
    return engine.own.call(engine.evaluator, ast, ctx);
  }
  try {
    return linearMatches(subject, pattern, (units) => {
      charge(meter, units);
    });
  } catch (err) {
    if (err instanceof PatternRefusal) {
      throw new CelEvalError(`Invalid regular expression: ${pattern}: ${err.message}`, { cause: err });
    }
    throw err;
  }
}

// `timestamp.getHours("America/New_York")` and its siblings: the one-argument overloads convert to a time zone.
function isTimeZoneCall(ast: ASTNode): boolean {
  return ast.op === "rcall" && TIME_ZONE_METHODS.has(ast.args[0]) && ast.args[2].length === 1;
}

// `duration(arg)`: a string argument past `MAX_DURATION_SOURCE` is refused before the lib's RegExp parses it.
function runDuration(engine: Lib, ast: Extract<ASTNode, { readonly op: "call" }>, ctx: unknown): unknown {
  const [argAst] = ast.args[1];
  if (argAst === undefined) {
    return engine.own.call(engine.evaluator, ast, ctx);
  }
  const value = engine.evaluator.run(argAst, ctx);
  if (typeof value === "string" && value.length > MAX_DURATION_SOURCE) {
    throw new CelEvalError(`duration() parses at most ${MAX_DURATION_SOURCE} characters`, { code: "cel_cost_exceeded" });
  }
  return runSettled(engine, ast, ctx, [[argAst, value]]);
}

// The string methods that search their receiver for their argument, each with the most needle units its native search
// compares at one receiver position. V8 searches forward naively below seven units and by Boyer-Moore above, so a
// forward search compares at most about seven; `lastIndexOf` searches backward naively, comparing the whole needle.
// `startsWith` and `endsWith` compare the needle once, which the reads already charge.
const SEARCH_WIDTH = { contains: 7, indexOf: 7, split: 7, lastIndexOf: Number.POSITIVE_INFINITY } as const satisfies Record<string, number>;

type SearchCall = RcallNode & { readonly args: readonly [keyof typeof SEARCH_WIDTH, ASTNode, ASTNode[]] };

function isSearchCall(ast: ASTNode): ast is SearchCall {
  return ast.op === "rcall" && Object.hasOwn(SEARCH_WIDTH, ast.args[0]);
}

// `subject.indexOf(needle)` and the other searches, charged for the compares the native search can make before it
// runs: a search is a step the meter cannot interrupt once it starts.
function runSearch(engine: Lib, ast: SearchCall, ctx: unknown, meter: CelMeter): unknown {
  const [method, receiverAst, [needleAst]] = ast.args;
  const subject = engine.evaluator.run(receiverAst, ctx);
  if (needleAst === undefined) {
    return runSettled(engine, ast, ctx, [[receiverAst, subject]]);
  }
  const needle = engine.evaluator.run(needleAst, ctx);
  if (typeof subject === "string" && typeof needle === "string") {
    charge(meter, (subject.length * Math.min(needle.length, SEARCH_WIDTH[method])) / CODE_UNITS_PER_UNIT);
  }
  return runSettled(engine, ast, ctx, [
    [receiverAst, subject],
    [needleAst, needle],
  ]);
}

// The string methods that walk their whole receiver in script or off the one-byte fast path, each with the receiver
// code units it costs at their measured speed: `size` counts code points with a `for…of` loop, and a case change on a
// two-byte string runs about as slow.
const SCAN_WIDTH = { size: 4, lowerAscii: 4, upperAscii: 4 } as const satisfies Record<string, number>;

type ScanMethod = keyof typeof SCAN_WIDTH;

function isScanMethod(name: string): name is ScanMethod {
  return Object.hasOwn(SCAN_WIDTH, name);
}

// A scan call, and the node it walks: `s.size()`, `s.lowerAscii()`, `s.upperAscii()` or `size(s)`.
interface Scan {
  readonly call: ASTNode;
  readonly method: ScanMethod;
  readonly receiver: ASTNode;
}

function scanOf(ast: ASTNode): Scan | null {
  if (ast.op === "rcall") {
    const [method, receiver, args] = ast.args;
    return isScanMethod(method) && args.length === 0 ? { call: ast, method, receiver } : null;
  }
  const [only] = ast.op === "call" && ast.args[0] === "size" ? ast.args[1] : [];
  return only === undefined ? null : { call: ast, method: "size", receiver: only };
}

// A scan, charged for its walk of a string receiver before it runs.
function runScan(engine: Lib, scan: Scan, ctx: unknown, meter: CelMeter): unknown {
  const receiver = engine.evaluator.run(scan.receiver, ctx);
  if (typeof receiver === "string") {
    charge(meter, (receiver.length * SCAN_WIDTH[scan.method]) / CODE_UNITS_PER_UNIT);
  }
  return runSettled(engine, scan.call, ctx, [[scan.receiver, receiver]]);
}

// `list.join()` and `list.join(separator)`: the lib joins natively, so the output's size is known only from the parts. A
// list of many empty strings and a long separator is a small value in and a huge string out. The call is refused here when
// its output would pass the budget, before the join allocates; the output's own charge, which the node pays as it
// returns, is not paid twice.
function isJoinCall(ast: ASTNode): ast is RcallNode {
  return ast.op === "rcall" && ast.args[0] === "join" && ast.args[2].length <= 1;
}

function runJoin(engine: Lib, ast: RcallNode, ctx: unknown, meter: CelMeter): unknown {
  const [, receiverAst, [separatorAst]] = ast.args;
  const list = engine.evaluator.run(receiverAst, ctx);
  const separator = separatorAst === undefined ? "" : engine.evaluator.run(separatorAst, ctx);
  if (Array.isArray(list) && typeof separator === "string") {
    let length = separator.length * Math.max(list.length - 1, 0);
    for (const part of list as readonly unknown[]) {
      length += typeof part === "string" ? part.length : 0;
    }
    if (meter.spent + length / CODE_UNITS_PER_UNIT > meter.limit) {
      throw costExceeded(meter);
    }
  }
  const operands: [ASTNode, unknown][] = [[receiverAst, list]];
  if (separatorAst !== undefined) {
    operands.push([separatorAst, separator]);
  }
  return runSettled(engine, ast, ctx, operands);
}

// The value of a node: an interception's for the calls this module guards, the lib's own for every other node.
function runNode(engine: Lib, ast: ASTNode, ctx: unknown, meter: CelMeter): unknown {
  if (ast.op === "rcall" && ast.args[0] === "matches") {
    return runMatches(engine, ast, ctx, meter);
  }
  if (ast.op === "call" && ast.args[0] === "duration") {
    return runDuration(engine, ast, ctx);
  }
  if (isSearchCall(ast)) {
    return runSearch(engine, ast, ctx, meter);
  }
  if (isJoinCall(ast)) {
    return runJoin(engine, ast, ctx, meter);
  }
  const scan = scanOf(ast);
  return scan === null ? engine.own.call(engine.evaluator, ast, ctx) : runScan(engine, scan, ctx, meter);
}

// Errors already charged. A throw passes up through every ancestor's `run`, and each sees the same object.
const chargedErrors = new WeakSet<object>();

// Charges a thrown error once, unless it is the meter's own refusal.
function chargeError(meter: CelMeter, err: unknown): void {
  if (typeof err === "object" && err !== null && err !== refusals.get(meter) && !chargedErrors.has(err)) {
    chargedErrors.add(err);
    charge(meter, ERROR_COST);
  }
}

// Shadows `run` and `tryEval` on the lib's evaluator, once: every node it evaluates is charged, every error it throws
// is charged once, a refusal is never absorbed, and `matches`, `duration`, the time-zone methods, the string searches,
// the string scans and `list.join` are intercepted.
function installMeter(evaluator: LibEvaluator): void {
  if (lib !== undefined) {
    return;
  }
  const engine: Lib = { evaluator, own: evaluator.run };
  lib = engine;
  const ownTryEval = evaluator.tryEval;
  // A refusal is never absorbed: it leaves the loop or the operand that caught it, so the evaluation ends at once
  // instead of refusing every remaining element of a long list one by one.
  evaluator.tryEval = (ast: ASTNode, ctx: unknown): unknown => {
    const result = ownTryEval.call(evaluator, ast, ctx);
    if (active !== null && result === refusals.get(active.meter)) {
      throw result;
    }
    return result;
  };
  evaluator.run = (ast: ASTNode, ctx: unknown): unknown => {
    const evaluation = active;
    if (evaluation === null) {
      // Only `evalCel` sets a meter; a program run any other way would run unbounded, so it is refused.
      throw new CelEvalError("a CEL program runs only through evalCel");
    }
    if (settled.has(ast)) {
      // Already evaluated and charged by an intercepted call.
      const value = settled.get(ast);
      settled.delete(ast);
      return value;
    }
    const { meter, sizes } = evaluation;
    charge(meter, isTimeZoneCall(ast) ? NODE_COST + TIME_ZONE_CALL_COST : NODE_COST);
    markPathStep(ast);
    let value: unknown;
    try {
      value = runNode(engine, ast, ctx, meter);
    } catch (err) {
      chargeError(meter, err);
      throw err;
    }
    if (!(pathSteps.has(ast) || isAccumulator(value, ctx))) {
      charge(meter, deepCost(value, sizes));
    }
    return value;
  };
}

// The root every program is parsed under. The lib evaluates a program's root node directly, not through `run`, so
// the user's expression is this macro's one argument: its evaluation then goes through the metered `run` like every
// node below it, and the macro hands the meter the evaluator.
const METERED_ROOT = "orbMeteredRoot";
const ROOT_PREFIX = `${METERED_ROOT}(\n`;
// The newline ends a trailing `//` comment in the user's source before the closing parenthesis.
const ROOT_SUFFIX = "\n)";

// The macro's one argument, as the `(ast)` signature guarantees it.
interface RootMacro {
  readonly args: readonly [ASTNode];
}

interface LibTypeChecker {
  readonly check: (ast: ASTNode, ctx: unknown) => unknown;
}

celEnvironment.registerFunction(`${METERED_ROOT}(ast): dyn`, ({ args }: RootMacro) => ({
  args,
  typeCheck: (checker: LibTypeChecker, macro: RootMacro, ctx: unknown): unknown => checker.check(macro.args[0], ctx),
  evaluate: (evaluator: LibEvaluator, macro: RootMacro, ctx: unknown): unknown => {
    installMeter(evaluator);
    return evaluator.run(macro.args[0], ctx);
  },
}));

// Whether a parsed program is exactly the root macro over the user's whole source. A source that closes the wrapper
// early (`x) || y(`) parses to some other root and is refused, so no part of a program escapes the meter.
function isMeteredRoot(ast: ASTNode, source: string): boolean {
  if (ast.op !== "call" || ast.args[0] !== METERED_ROOT || ast.args[1].length !== 1) {
    return false;
  }
  const [inner] = ast.args[1];
  return inner !== undefined && inner.start >= ROOT_PREFIX.length && inner.end <= ROOT_PREFIX.length + source.length;
}

export function isCelParseError(value: CelProgram | CelParseError): value is CelParseError {
  return value.kind === "cel-parse-error";
}

export const PARSE_REASON_UNFINISHED = "the expression ends before it is finished";
export const PARSE_REASON_QUOTE_OPEN = "a quoted text is never closed";
export const PARSE_REASON_STRAY_CLOSE = 'a closing ")" has no opening "("';
const PARSE_REASON_TOO_BIG = "the expression is nested too deeply or is too long";
const PARSE_REASON_ESCAPE = "a quoted text has a backslash sequence that is not valid";
const PARSE_REASON_UNREADABLE = "the expression could not be read";
/** The reason for a token the parser did not expect where the author wrote it, quoted as written. */
export function parseReasonUnexpected(written: string): string {
  return `unexpected "${written}"`;
}
// Lexer and parser codes, all from `@marcbachmann/cel-js` (its `parser.js` throws each by name).
const QUOTE_OPEN_CODES: ReadonlySet<string> = new Set(["newline_in_string", "unterminated_string", "unterminated_triple_quoted_string"]);
const POSITION_CODES: ReadonlySet<string> = new Set(["unexpected_character", "unexpected_token", "expected_token"]);

/** What a parse failure says in words an author can act on. The lib's own summary names tokens of the wrapper this
 *  module parses the source inside (`Unexpected token: RPAREN` for `1 +`), which the author never typed, so the reason is
 *  built from the lib's error code and the source text its range covers. A range past the source's end is the wrapper's:
 *  the expression stopped early. */
function plainParseReason(error: ParseError, source: string): string {
  const range = error.range;
  const start = range === undefined ? undefined : range.start - ROOT_PREFIX.length;
  const pastEnd = start === undefined || start >= source.length;
  const written = start === undefined || range === undefined || pastEnd ? "" : source.slice(Math.max(start, 0), range.end - ROOT_PREFIX.length).trim();
  if (QUOTE_OPEN_CODES.has(error.code)) {
    return PARSE_REASON_QUOTE_OPEN;
  }
  if (error.code === "invalid_number" || error.code === "invalid_exponent") {
    return `"${written}" is not a valid number`;
  }
  if (error.code === "reserved_identifier") {
    return `"${written}" is a reserved word`;
  }
  if (error.code === "limit_exceeded") {
    return PARSE_REASON_TOO_BIG;
  }
  if (/escape|surrogate/.test(error.code)) {
    return PARSE_REASON_ESCAPE;
  }
  if (!POSITION_CODES.has(error.code)) {
    return PARSE_REASON_UNREADABLE;
  }
  if (written !== "") {
    return parseReasonUnexpected(written);
  }
  // Only the wrapper's closing parenthesis is left over: the source closed one the author never opened.
  return error.code === "unexpected_character" ? PARSE_REASON_STRAY_CLOSE : PARSE_REASON_UNFINISHED;
}

/** Parse + validate a CEL source string. Enforces the ≤ 2 KiB cap, then compiles. Returns a reusable
 *  {@link CelProgram} or a {@link CelParseError} — NEVER throws (parse-time errors are values here). */
export function parseCel(source: string): CelProgram | CelParseError {
  if (!source.isWellFormed()) {
    return { kind: "cel-parse-error", message: "CEL source contains an unpaired UTF-16 surrogate" };
  }
  if (utf8ByteLength(source) > CEL_MAX_SOURCE_BYTES) {
    return { kind: "cel-parse-error", message: `CEL source exceeds the ${CEL_MAX_SOURCE_BYTES}-byte cap` };
  }
  // the parse error is returned as a CelParseError value, and each caller branches on
  // isCelParseError: validate.ts throws RuleValidationError("bad_cel"), dry-run.ts evaluatePredicate returns { error }, macro/registry.ts reports it
  // through pushExprError. Ends if a caller drops that branch.
  try {
    const program = celEnvironment.parse(`${ROOT_PREFIX}${source}${ROOT_SUFFIX}`);
    // The AST is captured but NEVER walked here — `rootIdentifiers` is the lazy door (see its doc). The
    // local type-only `ASTNode` annotation is what keeps the lib's node shape from leaking into the seam.
    const ast: ASTNode = program.ast;
    if (!isMeteredRoot(ast, source)) {
      return { kind: "cel-parse-error", message: "CEL source must be one expression" };
    }
    return {
      kind: "cel-program",
      evaluate: (bindings): unknown => program(bindings),
      rootIdentifiers: (): readonly string[] => {
        const out: string[] = [];
        collectRootIdentifiers(ast, out);
        return out;
      },
    };
  } catch (err) {
    if (err instanceof ParseError) {
      return { kind: "cel-parse-error", message: plainParseReason(err, source) };
    }
    // A non-ParseError from parse() is unexpected; surface it as a parse error rather than throwing —
    // the caller's contract is "parseCel never throws".
    return { kind: "cel-parse-error", message: err instanceof Error ? err.message : String(err) };
  }
}

// CEL integers arrive as bigint; JSON.stringify (the {{expr}} list/map coercion) can't serialize bigint,
// and the string plane is all-strings anyway — normalize to number, recursing through lists/maps. The copy is linear
// in the result's deep cost, which the meter charged when the program's root node returned it.
function normalizeCel(value: unknown): CelValue {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (Array.isArray(value)) {
    return value.map(normalizeCel);
  }
  if (value !== null && typeof value === "object") {
    // Null prototype: map keys are data, and a `__proto__` key copied into `{}` would re-parent the result instead.
    const out: Record<string, CelValue> = { __proto__: null };
    for (const [key, v] of Object.entries(value)) {
      out[key] = normalizeCel(v);
    }
    return out;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  // Anything else (undefined, functions, symbols) is not a CEL data value — coerce to its string form
  // rather than leak a non-CelValue; in practice the evaluator never returns these.
  if (isPrimitive(value)) {
    return String(value);
  }
  return typeof value === "function" ? value.toString() : JSON.stringify(value);
}

/** Evaluate a compiled program against `bindings`, spending `meter` (a fresh one-evaluation budget when absent).
 *  Returns the normalized {@link CelValue}; throws {@link CelEvalError} on a runtime failure or a spent meter (the
 *  caller catches → skip/`""`).
 *  @remarks A spent meter refuses even when the lib produced a value, so no lib path that catches an error can turn a
 *  refused step into an answer. */
export function evalCel(program: CelProgram, bindings: CelBindings, meter: CelMeter = createCelMeter()): CelValue {
  const outer = active;
  const startedAt = meter.clock();
  // The first charge reads the clock, so an evaluation on a meter whose time ran out is refused at once.
  active = { meter, sizes: new WeakMap(), startedAt, nextClockRead: meter.spent };
  try {
    const value = program.evaluate(bindings);
    if (isSpent(meter)) {
      throw costExceeded(meter);
    }
    return normalizeCel(value);
  } catch (err) {
    // Whatever leaves a spent meter's evaluation reads as its refusal.
    if (isSpent(meter)) {
      throw costExceeded(meter);
    }
    if (err instanceof CelEvalError) {
      throw err;
    }
    if (err instanceof EvaluationError) {
      throw new CelEvalError(err.summary, { cause: err });
    }
    throw new CelEvalError(err instanceof Error ? err.message : String(err), { cause: err });
  } finally {
    meter.elapsedMs += meter.clock() - startedAt;
    active = outer;
    settled.clear();
  }
}
