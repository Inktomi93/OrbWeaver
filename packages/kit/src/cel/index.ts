// kit/cel — the CEL expression seam. A THIN wrapper over `@marcbachmann/cel-js` so the dependency is
// pinned in ONE home (swap the lib here, nowhere else) and the evaluator stays isomorphic — the client
// rule-editor validates predicates with the exact same code the server dispatch uses. Two roles compose
// over one evaluator: automation rule predicates and the `{{expr::…}}` macro (kit/macro).
//
// THE RUNAWAY BOUND IS A COST METER, NOT THE SOURCE CAP. The ≤ 2 KiB parse cap bounds the program, not its run: a
// comprehension nested in a comprehension multiplies by the list length per level, `split` builds a list from any
// string, and `cel.bind` doubles a value per level. So every evaluation spends a `CelMeter`: each AST node evaluated
// costs {@link NODE_COST}, and each value a node produces or reads costs its DEEP size over {@link SIZE_UNIT}: a
// string's code units, and a list's or map's entries plus the deep sizes of what it holds. Past the limit the
// evaluation throws a `CelEvalError` coded `cel_cost_exceeded`, the refusal every caller already catches.
//
// WHAT THAT BOUNDS: every lib operation does work linear in the deep size of its operands (equality, `in`, `+`, `split`,
// `json()`, the result's copy) or constant work, and each operand was charged its deep size as the node that read it
// returned. So the evaluation's time and memory are linear in what it spends, whatever the program's shape. Deep, not
// top-level: `cel.bind(x, [x, x], …)` repeated d times shares one list per level, and every walk of it visits 2^d
// leaves. The three lib paths that do not fit that rule are handled here: `string.matches` and `duration(string)` run
// native backtracking RegExps, and a comprehension's accumulator is the same array at every step (`isAccumulator`).
// A caller that runs many evaluations for one request passes one meter to all of them, so their sum is bounded too
// (the macro engine's render, the chat assembly's turn, a Smart pick's roster lines).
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

// What one AST node evaluation costs, and how many units of deep size cost one unit. The limit is a calibration:
// 1,000,000 units took at most about 120 ms in the costliest shapes measured (deep equality over JSON, a list doubled
// through `cel.bind`) and 10 to 55 ms in the rest (a dense regex walk, nested empty repeats, a node walk, a split in a
// loop), while a real predicate or macro spends tens to thousands and a two-deep comprehension over 350 elements about
// two thirds of it.
const NODE_COST = 1;
const SIZE_UNIT = 8;
const CEL_EVAL_COST_LIMIT = 1_000_000;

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

/** The cost budget one or more evaluations spend. `spent` only grows; once it passes `limit`, every evaluation that
 *  spends this meter is refused. */
export interface CelMeter {
  spent: number;
  readonly limit: number;
}

/** A fresh meter holding one evaluation's budget. */
export function createCelMeter(): CelMeter {
  return { spent: 0, limit: CEL_EVAL_COST_LIMIT };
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
  const { op, args } = node as { readonly op?: unknown; readonly args?: unknown };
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

// Why an evaluation failed: a runtime fault in the program, or a spent meter.
type CelEvalErrorCode = "cel_eval_failed" | "cel_cost_exceeded";

/** Thrown by {@link evalCel} on a RUNTIME failure (missing field without `has()`, type mismatch, a spent
 *  {@link CelMeter}). The automation posture: the caller catches this and SKIPS the rule / renders `""` — the turn
 *  is never affected. A kit-local error so `@marcbachmann/cel-js`'s EvaluationError never leaks to catch sites. */
export class CelEvalError extends DomainOperationError {
  override readonly name = "CelEvalError";
  constructor(message: string, options?: { readonly cause?: unknown; readonly code?: CelEvalErrorCode }) {
    super(options?.code ?? "cel_eval_failed", message);
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

function costExceeded(meter: CelMeter): CelEvalError {
  return new CelEvalError(`CEL evaluation exceeded its cost limit of ${meter.limit}`, { code: "cel_cost_exceeded" });
}

function charge(meter: CelMeter, units: number): void {
  meter.spent += units;
  if (meter.spent > meter.limit) {
    throw costExceeded(meter);
  }
}

// A container whose deep size is cached: a list, a map (a `Map`, or the plain object a map literal, a binding or
// `json()` gives), or a set. Anything else is a scalar, sized by `leafSize`.
type Container = readonly unknown[] | Map<unknown, unknown> | Set<unknown> | Readonly<Record<string, unknown>>;

// A container's cached deep size, and the width it had when sized.
interface SizeEntry {
  readonly width: number;
  readonly size: number;
}

// Deep sizes for one evaluation. Its values do not change during the run, except a comprehension's accumulator, which
// only grows by `push`; so a list whose length outgrew its entry is sized again from where the entry stopped. The
// cache dies with the evaluation, because a host may change a binding between two evaluations.
type SizeCache = WeakMap<object, SizeEntry>;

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

// A scalar's size: a string's or bytes' length. Numbers, booleans, timestamps and durations are fixed-size.
function leafSize(value: unknown): number {
  if (typeof value === "string" || value instanceof Uint8Array) {
    return value.length;
  }
  return 0;
}

function widthOf(container: Container): number {
  if (Array.isArray(container)) {
    return container.length;
  }
  return container instanceof Map || container instanceof Set ? container.size : Object.keys(container).length;
}

// A cached entry is current unless its list has grown since.
function isSized(container: Container, cache: SizeCache): boolean {
  const entry = cache.get(container);
  return entry !== undefined && (!Array.isArray(container) || entry.width === container.length);
}

// The members a container's size adds over its cached entry: a grown list's new elements, else every key and value.
function unsizedMembers(container: Container, cache: SizeCache): readonly unknown[] {
  if (Array.isArray(container)) {
    return container.slice(cache.get(container)?.width ?? 0);
  }
  if (container instanceof Map) {
    return [...container.keys(), ...container.values()];
  }
  if (container instanceof Set) {
    return [...container];
  }
  return [...Object.keys(container), ...Object.values(container)];
}

function memberSize(member: unknown, cache: SizeCache): number {
  const container = asContainer(member);
  return container === null ? leafSize(member) : (cache.get(container)?.size ?? 0);
}

// The deep size of a value: one per member, plus each member's own deep size. Every container is sized once and
// cached, so a shared list is sized once however many paths reach it, and the walk is iterative, so a deeply nested
// `json()` result cannot overflow the stack.
function deepSize(value: unknown, cache: SizeCache): number {
  const root = asContainer(value);
  if (root === null) {
    return leafSize(value);
  }
  if (!isSized(root, cache)) {
    sizeUnsized(root, cache);
  }
  return cache.get(root)?.size ?? 0;
}

function sizeUnsized(root: Container, cache: SizeCache): void {
  const stack: Container[] = [root];
  const opened = new Set<Container>();
  for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
    if (isSized(top, cache)) {
      stack.pop();
    } else if (opened.has(top)) {
      stack.pop();
      cacheSize(top, cache);
    } else {
      opened.add(top);
      for (const member of unsizedMembers(top, cache)) {
        pushUnopened(stack, member, cache, opened);
      }
    }
  }
}

// Stacks a member to size before its container: a container neither sized nor already being sized.
function pushUnopened(stack: Container[], member: unknown, cache: SizeCache, opened: ReadonlySet<Container>): void {
  const child = asContainer(member);
  if (child !== null && !isSized(child, cache) && !opened.has(child)) {
    stack.push(child);
  }
}

// Sizes a container whose members are all sized, adding a grown list's new elements to its old entry.
function cacheSize(container: Container, cache: SizeCache): void {
  let size = Array.isArray(container) ? (cache.get(container)?.size ?? 0) : 0;
  for (const member of unsizedMembers(container, cache)) {
    size += 1 + memberSize(member, cache);
  }
  cache.set(container, { width: widthOf(container), size });
}

// Whether a value is the accumulator of the comprehension whose step is running. The lib's map and filter steps
// return the one array they push into, so charging it at every step would charge a list once per element it holds,
// quadratic in its length; it is charged once, when the comprehension returns it.
function isAccumulator(value: unknown, ctx: unknown): boolean {
  return typeof value === "object" && value !== null && typeof ctx === "object" && ctx !== null && "accuValue" in ctx && ctx.accuValue === value;
}

// The lib evaluator, as this module calls it: the documented `run(ast, ctx)` of a custom macro's `evaluate` hook.
interface LibEvaluator {
  run: (ast: ASTNode, ctx: unknown) => unknown;
}

// The lib's own default dialect: an identifier nobody declared is `dyn`.
const celEnvironment = new Environment({ unlistedVariablesAreDyn: true });

// The evaluation in progress: its meter and its deep-size cache; null outside one. Evaluation is synchronous, so one
// slot is enough.
interface ActiveEvaluation {
  readonly meter: CelMeter;
  readonly sizes: SizeCache;
}

let active: ActiveEvaluation | null = null;

// A value already evaluated for the node the lib is about to run, so an intercepted call's argument runs once.
let settled: { readonly ast: ASTNode; readonly value: unknown } | null = null;

// The lib evaluator's own `run`, captured when the meter shadows it.
let libRun: LibEvaluator["run"] | undefined;

// `subject.matches(pattern)`, run on the linear matcher. Values that are not two strings go to the lib, whose overload
// lookup refuses them before its RegExp handler is reached.
function runMatches(evaluator: LibEvaluator, ast: Extract<ASTNode, { readonly op: "rcall" }>, ctx: unknown, meter: CelMeter): unknown {
  const [, receiver, [patternAst]] = ast.args;
  const subject = evaluator.run(receiver, ctx);
  const pattern = patternAst === undefined ? undefined : evaluator.run(patternAst, ctx);
  if (typeof subject !== "string" || typeof pattern !== "string") {
    return libRun?.call(evaluator, ast, ctx);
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

// `duration(arg)`: a string argument past `MAX_DURATION_SOURCE` is refused before the lib's RegExp parses it. The
// argument is evaluated once here and handed to the lib's own call as already settled.
function runDuration(evaluator: LibEvaluator, ast: Extract<ASTNode, { readonly op: "call" }>, ctx: unknown, own: LibEvaluator["run"]): unknown {
  const [argAst] = ast.args[1];
  if (argAst !== undefined) {
    const value = evaluator.run(argAst, ctx);
    if (typeof value === "string" && value.length > MAX_DURATION_SOURCE) {
      throw new CelEvalError(`duration() parses at most ${MAX_DURATION_SOURCE} characters`, { code: "cel_cost_exceeded" });
    }
    settled = { ast: argAst, value };
  }
  try {
    return own.call(evaluator, ast, ctx);
  } finally {
    settled = null;
  }
}

// Shadows `run` on the lib's evaluator, once: every node it evaluates is charged, and `matches` and `duration` are
// intercepted.
function installMeter(evaluator: LibEvaluator): void {
  if (libRun !== undefined) {
    return;
  }
  const own = evaluator.run;
  libRun = own;
  evaluator.run = (ast: ASTNode, ctx: unknown): unknown => {
    const evaluation = active;
    if (evaluation === null) {
      // Only `evalCel` sets a meter; a program run any other way would run unbounded, so it is refused.
      throw new CelEvalError("a CEL program runs only through evalCel");
    }
    if (settled?.ast === ast) {
      // Already evaluated and charged by an intercepted call.
      const { value } = settled;
      settled = null;
      return value;
    }
    const { meter, sizes } = evaluation;
    charge(meter, NODE_COST);
    if (ast.op === "rcall" && ast.args[0] === "matches") {
      return runMatches(evaluator, ast, ctx, meter);
    }
    const value = ast.op === "call" && ast.args[0] === "duration" ? runDuration(evaluator, ast, ctx, own) : own.call(evaluator, ast, ctx);
    if (!isAccumulator(value, ctx)) {
      charge(meter, deepSize(value, sizes) / SIZE_UNIT);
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
      return { kind: "cel-parse-error", message: err.summary };
    }
    // A non-ParseError from parse() is unexpected; surface it as a parse error rather than throwing —
    // the caller's contract is "parseCel never throws".
    return { kind: "cel-parse-error", message: err instanceof Error ? err.message : String(err) };
  }
}

// CEL integers arrive as bigint; JSON.stringify (the {{expr}} list/map coercion) can't serialize bigint,
// and the string plane is all-strings anyway — normalize to number, recursing through lists/maps. The copy is linear
// in the result's deep size, which the meter charged when the program's root node returned it.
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
 *  @remarks A spent meter refuses even when the lib produced a value: `exists`, `||` and `&&` absorb an error from
 *  one operand, so the check after the run is what keeps a refused step from passing as an answer. */
export function evalCel(program: CelProgram, bindings: CelBindings, meter: CelMeter = createCelMeter()): CelValue {
  const outer = active;
  active = { meter, sizes: new WeakMap() };
  try {
    const value = program.evaluate(bindings);
    if (meter.spent > meter.limit) {
      throw costExceeded(meter);
    }
    return normalizeCel(value);
  } catch (err) {
    if (err instanceof CelEvalError) {
      throw err;
    }
    if (err instanceof EvaluationError) {
      throw new CelEvalError(err.summary, { cause: err });
    }
    throw new CelEvalError(err instanceof Error ? err.message : String(err), { cause: err });
  } finally {
    active = outer;
    settled = null;
  }
}
