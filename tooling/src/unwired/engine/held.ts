// The texts a string expression can take, followed through the checker for the DOM-hook pass (../scans/dom/dom.ts). A value is
// asked for at a path (an element of a list, an index of a tuple, a property of an object, a value of a Map), so a name
// held deep in a table is reached through the code that builds the table:
//
// - a literal type answers first; otherwise a name follows its symbol's declarations: an initializer, the list a for-of
//   walks, a destructured binding's place in its source, a parameter's default and each caller's argument, and the
//   element a list method hands its callback;
// - a member a type declares with no value of its own (`row.name` on an interface) is asked of its object instead;
// - a call yields its callee's returns, and the list methods carry the path through: `map` and `flatMap` through the
//   callback's returns, `filter` and the copies through the receiver, `find` and `at` to an element, a Map's
//   `get` to the value of each entry its constructor was handed, `Object.entries` and `Object.values` to each
//   property's value;
// - a function a record holds is also called through the record by a computed key, and a function a browser driver
//   runs in the page (`evaluate`) is handed the driver call's second argument as its last parameter.
//
// A walk ends when its strongly connected sets settle, never on a depth (Walk). A literal a walk reaches is marked reached, whether or not a
// literal type already answered, so a whole data-* string no site reaches is known. A wide part answers null: it can
// hold any name; an empty answer, and a literal that is not a string, hold none.
import type {
  CallExpression,
  ElementAccessExpression,
  Expression,
  Node,
  NodeArray,
  PropertyAccessExpression,
  TemplateExpression,
} from "@typescript/native/ast";
import {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isEnumMember,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, APIRequestGeneratorYield, Symbol as NativeSymbol } from "@typescript/native/sync";
import type { Library, LibraryNames } from "./library-names.ts";
import { ELEMENT_CALLBACKS, IN_PAGE, libraryNames, MAP, OBJECT, PLATFORM, PLAYWRIGHT_CORE } from "./library-names.ts";
import type { FunctionLike, NativeWorld } from "./native.ts";
import { isFunctionLike, nodeKey, resolvedSymbol, returnsOf, sameNode } from "./native.ts";
import type { AskOrder } from "./options.ts";
import { literalValues } from "./state.ts";

/** A text a string expression can take: one name; a head, `open`, when a span past it is wide; or a template whose
 *  spans each hold a finite list, `parts`, whose names are every pick of one alternative per part. A template is never
 *  multiplied out: its names are as many as the product of its lists, so ../scans/dom/patterns.ts matches it part by part. */
export interface Text {
  readonly text: string;
  readonly open: boolean;
  readonly parts?: readonly Part[];
}

/** One part of a template: fixed text, or the alternatives a span holds. */
type Part = string | readonly Text[];

/** What an expression can hold, or null when the checker holds it only as a wide type. */
export type Texts = readonly Text[] | null;

// One step into a value: any element of a list, one index of a tuple, one property, the value of a Map's entries, the
// value of any property of an object, or any of `choices` taken any number of times in any order, none included.
type Step =
  | { readonly kind: "element" }
  | { readonly kind: "index"; readonly at: number }
  | { readonly kind: "property"; readonly name: string }
  | { readonly kind: "map-value" }
  | { readonly kind: "value" }
  | { readonly kind: "repeat"; readonly choices: readonly Path[] };
type Path = readonly Step[];

const ELEMENT: Step = { kind: "element" };
const VALUE: Step = { kind: "value" };
// A Map entry is a `[key, value]` pair.
const ENTRY_VALUE: Step = { kind: "index", at: 1 };
// One ask's walk, a depth-first search of the (node, position) answers that settles each strongly connected set of them
// once (Tarjan). An answer reads the answers its expression asks for; a set of answers that read each other in a cycle
// is settled together, in rounds: every member starts with no texts, and each round computes every member again from
// the members' values of the round before, for as many rounds as the set has members. So a text reaches a member along
// every route through the set no longer than the set, whichever member the walk entered first and in whatever order the
// branches ran, and each member's answer is final for every ask. A member none of whose reads changed keeps its value
// without being computed again. A set no template builds texts in reaches the same answers without rounds: each member
// is a union of what it reads, so every text reaches it along a route no longer than the set, and a worklist computes
// a member again only when an answer it reads changed, against the answers as they stand. A set a template builds
// texts in, round on round, keeps the rounds: they are what bound its texts.
//
// A walk that returns to a node at a position that only grew in front of an open frame's, by steps X and entered
// through the same call, is asked at X, then X taken any number of times, then the frame's position: a list walked by
// `next` holds the name at every depth. X is the route back to the node, read off the position exactly as the route
// built it, so no position is folded and a redirected position is never grown again: either would pass off part of a
// route, or a set the repeat already holds, as a route. A growth over a position that is a run of its repeat's choices,
// then that repeat, joins the repeat as one more choice, so such a position holds one repeat: a tree walked by `l` and
// `r` in any order is asked at `(l|r)*`, and every growth comes back to finitely many positions. A route reads no step of
// the position behind it, so any order of the choices is a route the walk can take; a structure they step into ends
// where its literals end.
//
// The search visits the same expressions whatever the values: a template asks every span, a Map's `get` asks the callee
// too, and a member read asks its object whatever its declarations hold, so a round reads only answers the search met. Each ask owns its walk: the asks of one batch run
// interleaved, so an open frame of one ask is no cycle of another.
interface Walk {
  // The node the ask is of.
  readonly asked: Node;
  // The Tarjan index of each answer met and not yet settled.
  readonly index: Map<string, number>;
  readonly stack: string[];
  // The open frames, outermost first, and by node its innermost one.
  readonly frames: Frame[];
  readonly open: Map<string, Frame>;
  // The open call expressions, innermost last: the call a frame opened under is the one it was entered through.
  readonly calls: string[];
  // Each answer's node and position and the answers it reads, kept until its set settles.
  readonly met: Map<string, Met>;
  // The answers the search gave wide past their node's bound, kept for this ask's settling rounds alone.
  readonly wide: Set<string>;
  // While a set settles: the members' values of the round before, and the member a round computes.
  settling: { readonly round: ReadonlyMap<string, Texts>; readonly member: Met } | null;
  // How many answers the search has opened: the next one's Tarjan index.
  searched: number;
  // The lowest Tarjan index an answer leaned on since the innermost template began asking its spans.
  lowest: number;
  // How many non-grown positions each node was searched at in this ask.
  readonly positions: Map<string, number>;
  readonly cost: AskCost;
}

interface Frame {
  readonly key: string;
  // The frame open at the same node before this one: the chain holds each open frame once, however deep the node recurs.
  readonly prior: Frame | undefined;
  readonly path: Path;
  readonly index: number;
  // The innermost open call this frame was entered through; null outside every call.
  readonly via: string | null;
  readonly reads: Set<string>;
  readonly grown: Map<string, Path>;
  low: number;
  // The set this answer settles in is no union of its reads, so it settles by its rounds: a template of the answer joins
  // a span that reads an open answer, which builds texts round on round, or a `??` of it falls back when its left side,
  // which reads an open answer, turns wide, which drops the texts that side held.
  byRounds: boolean;
}

// An answer the search met: where it is asked, the answers it reads, and the grown positions it asked repeated instead.
interface Met {
  readonly node: Node;
  readonly path: Path;
  readonly reads: ReadonlySet<string>;
  readonly grown: ReadonlyMap<string, Path>;
  readonly byRounds: boolean;
  // The lowest Tarjan index the answer leaned on: a later read of it leans on its set that far down.
  readonly low: number;
}

/** What one ask cost: the answers its walk computed, the cycles and grown positions it met, how many computations settled alone
 *  (final) and how many settled with a set, and how many answers an earlier ask had already kept. */
export interface AskCost {
  steps: number;
  cuts: number;
  final: number;
  partial: number;
  memoHits: number;
  /** The most answers one strongly connected set of the ask held. */
  set: number;
  /** How many member computations its sets took to settle. */
  rounds: number;
}

const newWalk = (asked: Node): Walk => ({
  asked,
  index: new Map(),
  stack: [],
  frames: [],
  open: new Map(),
  calls: [],
  met: new Map(),
  wide: new Set(),
  settling: null,
  searched: 0,
  lowest: Number.POSITIVE_INFINITY,
  positions: new Map(),
  cost: { steps: 0, cuts: 0, final: 0, partial: 0, memoHits: 0, set: 0, rounds: 0 },
});

// The open frame's answer reads the answer at Tarjan index `index`, which is not settled.
function leanOn(walk: Walk, index: number): void {
  const top = walk.frames.at(-1);
  if (top !== undefined) {
    top.low = Math.min(top.low, index);
  }
  walk.lowest = Math.min(walk.lowest, index);
}

// Two answers that hold the same texts.
const textsKey = (texts: Texts): string =>
  texts === null
    ? "null"
    : texts
        .map(({ text, open }) => `${String(open)}:${text}`)
        .toSorted()
        .join("\n");

const GET = "get";
// The operators whose either operand may be the value: `&&`'s left when falsy, `||` and `??`'s right as the fallback.
const LOGICAL: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken]);
const UNDEFINED = "undefined";
const NO_TEXT: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword]);
/** The `Object` statics that list an object's property values: `entries` as the second of each pair. */
const OBJECT_VALUES: ReadonlyMap<string, Path> = new Map([
  ["entries", [ELEMENT, { kind: "index", at: 1 }]],
  ["values", [ELEMENT]],
]);
/** The list methods that return a list of the receiver's own elements. */
const SAME_ELEMENTS: ReadonlySet<string> = new Set(["filter", "slice", "toSorted", "toReversed", "sort", "reverse", "concat"]);
/** The list methods that return one of the receiver's elements. */
const ONE_ELEMENT: ReadonlySet<string> = new Set(["find", "findLast", "at"]);

// The text of a name a property, binding or key spells, when it is a plain one.
function nameText(node: Node | undefined): string | null {
  if (node !== undefined && (isIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isNumericLiteral(node))) {
    return node.text;
  }
  return null;
}

// The name of the variable whose object literal holds a function as a property's value.
function recordHolder(fn: FunctionLike): Node | undefined {
  if (!isPropertyAssignment(fn.parent)) {
    return undefined;
  }
  let at: Node = fn.parent.parent;
  while (isAsExpression(at.parent) || isSatisfiesExpression(at.parent) || isParenthesizedExpression(at.parent)) {
    at = at.parent;
  }
  return isVariableDeclaration(at.parent) && isIdentifier(at.parent.name) ? at.parent.name : undefined;
}

// A call of a method `names` lists for `library`, whose own declaration is that library's.
const libraryCall = (
  node: Node,
  methods: ReadonlySet<string>,
  library: Library,
  names: LibraryNames,
): node is CallExpression & {
  readonly expression: PropertyAccessExpression;
} =>
  isCallExpression(node) &&
  isPropertyAccessExpression(node.expression) &&
  methods.has(node.expression.name.text) &&
  names.declaredBy(node.expression.name, library);

// What a reference to a function hands its parameter at `index`: a call's argument when the reference is the callee,
// a driver call's second argument when the reference is the in-page function a driver runs.
function handedAt(
  { name, caller }: { readonly name: Node; readonly caller: Node | undefined },
  fn: FunctionLike,
  index: number,
  names: LibraryNames,
): Expression | undefined {
  const driver = name.parent;
  if (libraryCall(driver, IN_PAGE, PLAYWRIGHT_CORE, names) && sameNode(driver.arguments[0], name)) {
    return index === fn.parameters.length - 1 ? driver.arguments[1] : undefined;
  }
  if (caller !== undefined && isCallExpression(caller) && (sameNode(caller.expression, name) || sameNode(caller.expression, name.parent))) {
    return caller.arguments[index];
  }
  return undefined;
}

// The value an in-page callback is handed: the driver call's second argument.
function inPageArgument(fn: FunctionLike, names: LibraryNames): Expression | undefined {
  const call = fn.parent;
  if (libraryCall(call, IN_PAGE, PLAYWRIGHT_CORE, names) && sameNode(call.arguments[0], fn)) {
    return call.arguments[1];
  }
  return undefined;
}

// The list a callback is handed the elements of, when it is the first argument of a list method.
function callbackReceiver(fn: FunctionLike, names: LibraryNames): Expression | undefined {
  const call = fn.parent;
  if (libraryCall(call, ELEMENT_CALLBACKS, PLATFORM, names) && sameNode(call.arguments[0], fn)) {
    return call.expression.expression;
  }
  return undefined;
}

// A literal that is not a string, or `undefined`, holds no name at any path.
const holdsNoText = (node: Node): boolean => NO_TEXT.has(node.kind) || isNumericLiteral(node) || (isIdentifier(node) && node.text === UNDEFINED);

// Whether `path` ends with `tail`, step for step.
function endsWith(path: Path, tail: Path): boolean {
  const offset = path.length - tail.length;
  return offset >= 0 && tail.every((step, index) => JSON.stringify(step) === JSON.stringify(path[offset + index]));
}

const stepKey = (steps: Path): string => JSON.stringify(steps);

// The most positions one node is searched at. A member path that grows through several call sites in turn reaches grown
// positions without end: each growth folds only into a frame entered through its own call, so the prefix in front of a
// repeat keeps growing, and the positions within any size are exponential in it. Grown positions are counted per node
// across every ask, so growth costs at most this many searches per node. A position with no repeat is not
// always one a route spells: a branching chain of wrappers adds a member step at each layer, so one ask reaches a shared
// node at one position per route and the count doubles per layer. Those positions are counted per node per ask: one ask
// is bounded, while a helper many sites ask at their own member stays unbounded because each site is its own ask and
// carries one position (`tests/tooling/unwired/graph-dom.int.test.ts`, "a keyed helper asked from hundreds of sites
// resolves at every site, none bounded"). Per-ask counting is order-independent: no ask's bound depends on another ask.
// Past this many a node answers wide at that position (the walk cannot say what it holds, and wide claims nothing), and
// each bounded node is listed ({@link HeldTexts.boundedAt}).
const POSITIONS_PER_NODE = 256;

// The most texts one answer holds, and the longest text a template spells. A set a template builds texts in settles by
// rounds, and a template that reads its own set through two routes doubles its spelling each round: with no bound, the
// rounds cost the set's size times rounds times a text that grows without end. Past the first an answer is wide, past
// the second the template is open at its head; both stay put round on round, so the rounds end, and each node is listed
// ({@link HeldTexts.boundedAt}).
const TEXTS_PER_ANSWER = 1024;
const TEXT_LENGTH = 1024;

// The steps past which one ask prints a line of its own, while it runs: a heartbeat names only the ask with the most
// steps, and a run that dies in one ask's walk should say where that walk was and how wide.
const ASK_STEPS_WARNED = 100_000;

// The asks one compiler batch runs side by side. The asks of a batch advance together, one compiler round trip at a
// time, so each searches a set none of them has settled yet and pays for the whole set itself; asks a page later read
// its settled answers. Smaller pages cost more round trips.
const ASKS_PER_PAGE = 128;

const isGrown = (path: Path): boolean => path.some(({ kind }) => kind === "repeat");

// Whether `path` grew in front of the position of a frame open at node `at`, through any call: a route back to the node
// that spells a longer position, which routes through several call sites in turn spell without end.
function extendsOpen(walk: Walk, at: string, path: Path): boolean {
  for (let frame = walk.open.get(at); frame !== undefined; frame = frame.prior) {
    if (frame.path.length < path.length && endsWith(path, frame.path)) {
      return true;
    }
  }
  return false;
}

// A repeat over `choices`, each held once, in one order, so equal sets give one key.
function repeatOf(choices: readonly Path[]): Step {
  return {
    kind: "repeat",
    choices: [...new Map(choices.map((choice) => [stepKey(choice), choice])).entries()].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, choice]) => choice),
  };
}

// The position a walk asks for `path` at node `at` when it grew in front of an open frame's there, entered through the
// same call, by steps that hold no repeat: those steps, then a repeat of them, then the frame's position. When the frame's
// position is its own choices then a repeat of them, the steps join that repeat instead. Null otherwise.
function grownPath(walk: Walk, at: string, path: Path): Path | null {
  const via = walk.calls.at(-1) ?? null;
  const open: Frame[] = [];
  for (let frame = walk.open.get(at); frame !== undefined; frame = frame.prior) {
    open.unshift(frame);
  }
  const [earlier] = open
    .filter((frame) => frame.via === via && frame.path.length < path.length && endsWith(path, frame.path))
    .toSorted((a, b) => b.path.length - a.path.length);
  if (earlier === undefined) {
    return null;
  }
  const steps = path.slice(0, path.length - earlier.path.length);
  if (steps.some(({ kind }) => kind === "repeat")) {
    return null;
  }
  const held = earlier.path.findIndex(({ kind }) => kind === "repeat");
  const repeat = earlier.path[held];
  if (repeat?.kind !== "repeat") {
    return [...steps, repeatOf([steps]), ...earlier.path];
  }
  const prefix = earlier.path.slice(0, held);
  // a prefix that is no run of the repeat's choices came in through another call site; it joins the repeat as a choice
  // of its own, so a position never holds a repeat behind another
  const choices = isRun(prefix, repeat.choices) ? [...repeat.choices, steps] : [...repeat.choices, prefix, steps];
  return [...steps, repeatOf(choices), ...earlier.path.slice(held + 1)];
}

// Whether `steps` is a run of `choices`, each taken whole, in any order.
function isRun(steps: Path, choices: readonly Path[]): boolean {
  const reached = new Set([0]);
  for (let at = 0; at < steps.length; at += 1) {
    if (reached.has(at)) {
      for (const choice of choices) {
        if (choice.length > 0 && stepKey(steps.slice(at, at + choice.length)) === stepKey(choice)) {
          reached.add(at + choice.length);
        }
      }
    }
  }
  return reached.has(steps.length);
}

// The head every name of an open template starts with: its fixed text up to the first span that holds a list, then a
// lone open answer's own head.
function headOf(parts: readonly Part[], answer: Texts): string {
  const [first] = parts;
  const head = typeof first === "string" ? first : "";
  const [lone] = answer ?? [];
  return parts.length === 1 && answer?.length === 1 && lone !== undefined ? `${head}${lone.text}` : head;
}

/** A template's spelling: fixed text, and each span's alternatives as `{a|b}`. Linear in the lists, never their product. */
function spelled(parts: readonly Part[]): string {
  return parts.map((part) => (typeof part === "string" ? part : `{${part.map(({ text }) => text).join("|")}}`)).join("");
}

// A walk step's generator: it yields the compiler's requests, and a nested step for the driver to run.
type Deep<Return> = Generator<APIRequestGeneratorYield | Nested<unknown>, Return, unknown>;

// A step the walk asks of a step: the driver runs it on its own stack, so how deep the walk goes costs no call stack,
// and puts its answer here.
class Nested<Return> {
  readonly step: Deep<Return>;
  answer: { readonly value: Return } | null = null;

  constructor(step: Deep<Return>) {
    this.step = step;
  }
}

// `step`'s answer, run by the driver.
function* nested<Return>(step: Deep<Return>): Deep<Return> {
  const request = new Nested(step);
  yield request;
  if (request.answer === null) {
    throw new Error("the driver resumed a step before the step it nested answered");
  }
  return request.answer.value;
}

// What a step is resumed with: nothing, a request's answer, or the error the step it nested threw.
type Sent = { readonly value: unknown } | { readonly error: unknown };

// What resuming a step gave: its next yield, what it threw, or null when it answered.
type Resumed = { readonly yielded: APIRequestGeneratorYield | Nested<unknown> } | { readonly threw: unknown } | null;

// Resume `top` with `sent`, keeping its answer in its slot.

function resume<Return>(top: Nested<Return>, sent: Sent): Resumed {
  try {
    const step = "error" in sent ? top.step.throw(sent.error) : top.step.next(sent.value);
    if (step.done === true) {
      top.answer = { value: step.value };
      return null;
    }
    return { yielded: step.value };
  } catch (error) {
    return { threw: error };
  }
}

// Hand a request to the compiler: its answer, or the error it fails with.
function* forward(request: APIRequestGeneratorYield): APIRequestGenerator<Sent> {
  try {
    return { value: yield request };
  } catch (error) {
    return { error };
  }
}

// Run `root` and every step it nests on one stack of generators, in the order a call would run them, handing the
// compiler's requests out and a step's answer, or its throw, back to the step that nested it.
function* drive<Return>(step: Deep<Return>): APIRequestGenerator<Return> {
  const root = new Nested(step);
  const stack: Nested<unknown>[] = [root];
  let sent: Sent = { value: undefined };
  for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
    const resumed: Resumed = resume(top, sent);
    if (resumed === null || "threw" in resumed) {
      stack.pop();
      sent = resumed === null ? { value: undefined } : { error: resumed.threw };
    } else if (resumed.yielded instanceof Nested) {
      stack.push(resumed.yielded);
      sent = { value: undefined };
    } else {
      sent = yield* forward(resumed.yielded);
    }
  }
  if ("error" in sent) {
    throw sent.error;
  }
  if (root.answer === null) {
    throw new Error("the walk's stack emptied before its root answered");
  }
  return root.answer.value;
}

// One order for a set of texts.
const byText = (a: Text, b: Text): number => {
  const [left, right] = [`${String(a.open)}:${a.text}`, `${String(b.open)}:${b.text}`];
  return Number(left > right) - Number(left < right);
};

// The union of several answers: null when any is wide, since a wide part can hold any name. No answers is no texts:
// an empty list, or a branch that returns none.
function union(parts: readonly Texts[]): Texts {
  if (parts.some((part) => part === null)) {
    return null;
  }
  const seen = new Map<string, Text>();
  for (const text of parts.flatMap((part) => part ?? [])) {
    seen.set(`${String(text.open)}:${text.text}`, text);
  }
  return [...seen.values()];
}

/** The texts the expressions of one world can take, and the literals the asks reached. */
export class HeldTexts {
  readonly #world: NativeWorld;
  readonly #reached = new Set<string>();
  // The settled answers, shared by every ask (Walk).
  readonly #final = new Map<string, Texts>();
  #steps = 0;
  #asks = 0;
  // How many grown positions each node was searched at across every ask, and how many answers a bound widened.
  readonly #positions = new Map<string, number>();
  readonly #ids = new Map<string, number>();
  // The characters the settled answers and the ids keep, for every ask: their keys, their texts, each spelling once.
  #kept = 0;
  // The compiler batches the asks ran in.
  #pages = 0;
  #bounded = 0;
  // Each node a bound answered wide or open at, so a row the bound widened can be traced to it.
  readonly #boundedNodes = new Map<string, Node>();
  // The ask that took the most steps so far, running or done.
  #most: Walk | null = null;
  // Under measurement: each ask's cost by the node asked.
  readonly #measure: boolean;
  readonly #warn: (line: string) => void;
  readonly #reversed: boolean;
  readonly #costs = new Map<Node, AskCost>();

  constructor(world: NativeWorld, { warn, order }: { readonly warn: (line: string) => void; readonly order: AskOrder }) {
    this.#world = world;
    this.#warn = warn;
    this.#reversed = order === "reversed";
    this.#measure = world.timed;
    world.gauges.set("held steps", () => this.#steps);
    world.gauges.set("held asks", () => this.#asks);
    world.gauges.set("held steps/ask", () => (this.#asks === 0 ? 0 : Math.round(this.#steps / this.#asks)));
    world.gauges.set("held most", () => this.#most?.cost.steps ?? 0);
    world.gauges.set("held most set", () => this.#most?.cost.set ?? 0);
    world.gauges.set("held most open", () => this.#most?.stack.length ?? 0);
    world.gauges.set("held most rounds", () => this.#most?.cost.rounds ?? 0);
    world.gauges.set("held bounded", () => this.#bounded);
    world.gauges.set("held kept", () => this.#kept);
    world.gauges.set("held pages", () => this.#pages);
  }

  /** What the ask of `node` cost, when the world measures itself. */
  costOf(node: Node): AskCost | undefined {
    return this.#costs.get(node);
  }

  /** Where the ask that took the most steps so far sits, as `file:line`, or `none`. */
  get mostAt(): string {
    const asked = this.#most?.asked;
    return asked === undefined ? "none" : this.#lineOf(asked);
  }

  /** Every node the per-node position bound answered wide at, as sorted `file:line`s. */
  get boundedAt(): readonly string[] {
    return [...new Set([...this.#boundedNodes.values()].map((node) => this.#lineOf(node)))].sort();
  }

  #lineOf(node: Node): string {
    const { file, position } = this.#world.siteOf(node);
    return `${file}:${String(node.getSourceFile().getLineAndCharacterOfPosition(position).line + 1)}`;
  }

  /** How many answers the asks kept for each other. */
  get finalAnswers(): number {
    return this.#final.size;
  }

  /** How many (node, position) answers the asks computed, a settling set's rounds included. */
  get steps(): number {
    return this.#steps;
  }

  /** Whether an ask reached this literal. */
  reached(node: Node): boolean {
    return this.#reached.has(nodeKey(node));
  }

  /** Mark the string literals `node`'s own value spells as reached: its branches and logical operands, and a name's
   *  initializer one hop away, following nothing further. A value read from its type still names the literals it
   *  spells, and only those. */
  *reachValue(node: Node, hops = 1): APIRequestGenerator<void> {
    if (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node)) {
      yield* this.reachValue(node.expression, hops);
    } else if (isConditionalExpression(node)) {
      yield* this.reachValue(node.whenTrue, hops);
      yield* this.reachValue(node.whenFalse, hops);
    } else if (isBinaryExpression(node) && LOGICAL.has(node.operatorToken.kind)) {
      yield* this.reachValue(node.left, hops);
      yield* this.reachValue(node.right, hops);
    } else if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      this.#reached.add(nodeKey(node));
    } else if (isIdentifier(node) && hops > 0) {
      yield* this.#reachInitializers(node, hops - 1);
    }
  }

  // The literals the initializers of a name's variable declarations spell.
  *#reachInitializers(name: Node, hops: number): APIRequestGenerator<void> {
    const symbol = yield* resolvedSymbol(this.#world, name);
    for (const handle of symbol?.declarations ?? []) {
      const declaration = this.#world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
      if (declaration !== undefined && isVariableDeclaration(declaration) && declaration.initializer !== undefined) {
        yield* this.reachValue(declaration.initializer, hops);
      }
    }
  }

  /** The texts each of `nodes` can take, in their order. */
  textsOf(nodes: readonly Node[]): Texts[] {
    return this.#paged(nodes, (node) => this.texts(node));
  }

  /** The texts any element of each list in `nodes` holds, in their order. */
  elementsOf(nodes: readonly Node[]): Texts[] {
    return this.#paged(nodes, (node) => this.elements(node));
  }

  // The answers in the order of `nodes`, whichever order the asks ran in.
  #paged(nodes: readonly Node[], ask: (node: Node) => APIRequestGenerator<Texts>): Texts[] {
    const ordered = this.#reversed ? nodes.toReversed() : nodes;
    const answers: Texts[] = [];
    for (let start = 0; start < ordered.length; start += ASKS_PER_PAGE) {
      this.#pages += 1;
      answers.push(...this.#world.batch(ordered.slice(start, start + ASKS_PER_PAGE).map(ask)));
    }
    return this.#reversed ? answers.toReversed() : answers;
  }

  /** The texts `node` can take. */
  *texts(node: Node): APIRequestGenerator<Texts> {
    const walk = this.#ask(node);
    return yield* drive(this.#at(node, [], walk));
  }

  /** The texts any element of the list `node` holds; a shorthand property asks the binding it names. */
  *elements(node: Node): APIRequestGenerator<Texts> {
    const walk = this.#ask(node);
    if (isShorthandPropertyAssignment(node)) {
      return yield* drive(this.#symbol(yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(node), [ELEMENT], walk));
    }
    return yield* drive(this.#at(node, [ELEMENT], walk));
  }

  #ask(node: Node): Walk {
    this.#asks += 1;
    const walk = newWalk(node);
    if (this.#measure) {
      this.#costs.set(node, walk.cost);
    }
    return walk;
  }

  *#at(node: Node, path: Path, walk: Walk): Deep<Texts> {
    if (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node)) {
      return yield* nested(this.#at(node.expression, path, walk));
    }
    if (isConditionalExpression(node)) {
      return union([yield* nested(this.#at(node.whenTrue, path, walk)), yield* nested(this.#at(node.whenFalse, path, walk))]);
    }
    if (isBinaryExpression(node) && (node.operatorToken.kind === SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === SyntaxKind.BarBarToken)) {
      return union([yield* nested(this.#at(node.left, path, walk)), yield* nested(this.#at(node.right, path, walk))]);
    }
    if (holdsNoText(node)) {
      return [];
    }
    return path.length === 0 ? yield* nested(this.#whole(node, walk)) : yield* nested(this.#inValue(node, path, walk));
  }

  // A value asked for at a position: a literal's part, a Map's entries, else what its declarations hold there.
  *#inValue(node: Node, path: Path, walk: Walk): Deep<Texts> {
    const [first, ...rest] = path;
    if (first?.kind === "repeat") {
      const found = [yield* nested(this.#at(node, rest, walk))];
      for (const choice of first.choices) {
        found.push(yield* nested(this.#at(node, [...choice, ...path], walk)));
      }
      return union(found);
    }
    if (isArrayLiteralExpression(node)) {
      return yield* nested(this.#inList(node.elements, path, walk));
    }
    if (isObjectLiteralExpression(node)) {
      return yield* nested(this.#inObject(node.properties, path, walk));
    }
    if (
      isNewExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === MAP &&
      libraryNames(this.#world).declaredBy(node.expression, PLATFORM) &&
      path[0]?.kind === "map-value"
    ) {
      const [entries] = node.arguments ?? [];
      return entries === undefined ? null : yield* nested(this.#at(entries, [ELEMENT, ENTRY_VALUE, ...path.slice(1)], walk));
    }
    return yield* nested(this.#follow(node, path, walk));
  }

  // A value asked for whole: a literal, a template, a literal type, else what its declarations hold. The declarations
  // are walked even when the type answered, so the literals they hold are reached.
  *#whole(node: Node, walk: Walk): Deep<Texts> {
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      this.#reached.add(nodeKey(node));
      return [{ text: node.text, open: false }];
    }
    if (isTemplateExpression(node)) {
      return yield* nested(this.#template(node, walk));
    }
    const { checker } = this.#world;
    const typed = yield* literalValues(yield* checker.getTypeAtLocation.gen(node));
    const held = yield* nested(this.#follow(node, [], walk));
    return typed === null ? held : typed.map((text) => ({ text, open: false }));
  }

  // Every span's answer, asked whatever the others hold (Walk); a span that reads an open answer marks the open answer
  // whose template this is as building texts.
  *#spans(spans: readonly { readonly expression: Expression }[], walk: Walk): Deep<readonly Texts[]> {
    const answers: Texts[] = [];
    for (const span of spans) {
      answers.push(yield* nested(this.#byRoundsIfOpen(this.#at(span.expression, [], walk), walk)));
    }
    return answers;
  }

  // `step`'s answer; when it reads an answer of the open set the innermost open answer settles in, that answer's set
  // settles by its rounds (Frame).
  *#byRoundsIfOpen<Return>(step: Deep<Return>, walk: Walk): Deep<Return> {
    const lowest = walk.lowest;
    walk.lowest = Number.POSITIVE_INFINITY;
    const answer = yield* nested(step);
    const top = walk.frames.at(-1);
    if (top !== undefined && walk.lowest <= top.index) {
      top.byRounds = true;
    }
    walk.lowest = Math.min(lowest, walk.lowest);
    return answer;
  }

  *#template(node: TemplateExpression, walk: Walk): Deep<Texts> {
    const spans = node.templateSpans;
    const parts: Part[] = [node.head.text];
    const fixed = (text: string): void => {
      const last = parts.at(-1);
      if (typeof last === "string") {
        parts[parts.length - 1] = `${last}${text}`;
      } else {
        parts.push(text);
      }
    };
    const answers = yield* nested(this.#spans(spans, walk));
    for (const [at, span] of spans.entries()) {
      const answer = answers[at] ?? null;
      if (answer === null || answer.some(({ open }) => open)) {
        return [{ text: headOf(parts, answer), open: true }];
      }
      if (answer.length === 0) {
        return [];
      }
      const [only] = answer;
      if (answer.length === 1 && only !== undefined && only.parts === undefined) {
        fixed(only.text);
      } else {
        parts.push(answer);
      }
      fixed(span.literal.text);
    }
    const [whole] = parts;
    const spelling = parts.length === 1 && typeof whole === "string" ? whole : spelled(parts);
    if (spelling.length > TEXT_LENGTH) {
      this.#bound(node);
      return [{ text: headOf(parts, null), open: true }];
    }
    return parts.length === 1 ? [{ text: spelling, open: false }] : [{ text: spelling, open: false, parts }];
  }

  // An answer past TEXTS_PER_ANSWER texts, wide.
  #capped(answer: Texts, node: Node): Texts {
    if (answer !== null && answer.length > TEXTS_PER_ANSWER) {
      this.#bound(node);
      return null;
    }
    return answer;
  }

  #bound(node: Node): void {
    this.#bounded += 1;
    this.#boundedNodes.set(nodeKey(node), node);
  }

  *#inList(elements: readonly Node[], [step, ...rest]: Path, walk: Walk): Deep<Texts> {
    if (step?.kind === "index") {
      const before = elements.slice(0, step.at + 1);
      const element = elements[step.at];
      return element === undefined || before.some(isSpreadElement) ? null : yield* nested(this.#at(element, rest, walk));
    }
    if (step?.kind !== "element") {
      return null;
    }
    const found: Texts[] = [];
    for (const element of elements) {
      found.push(
        isSpreadElement(element) ? yield* nested(this.#at(element.expression, [ELEMENT, ...rest], walk)) : yield* nested(this.#at(element, rest, walk)),
      );
    }
    return union(found);
  }

  // A property of an object literal: its own assignment, a shorthand's value, else the spreads that may carry it.
  *#inObject(properties: readonly Node[], [step, ...rest]: Path, walk: Walk): Deep<Texts> {
    // An object read by a key the code computes reads any of its properties.
    if (step?.kind === "value" || step?.kind === "element") {
      return yield* nested(this.#everyValue(properties, rest, walk));
    }
    if (step?.kind !== "property") {
      return null;
    }
    for (const property of properties.toReversed()) {
      if (isPropertyAssignment(property) && nameText(property.name) === step.name) {
        return yield* nested(this.#at(property.initializer, rest, walk));
      }
      if (isShorthandPropertyAssignment(property) && nameText(property.name) === step.name) {
        const symbol = yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(property);
        return yield* nested(this.#symbol(symbol, rest, walk));
      }
    }
    const spreads = properties.filter(isSpreadAssignment);
    const found: Texts[] = [];
    for (const spread of spreads) {
      found.push(yield* nested(this.#at(spread.expression, [step, ...rest], walk)));
    }
    return union(found);
  }

  // Any property's value: each assignment, each shorthand's value and each spread's values.
  *#everyValue(properties: readonly Node[], rest: Path, walk: Walk): Deep<Texts> {
    const found: Texts[] = [];
    for (const property of properties) {
      if (isPropertyAssignment(property)) {
        found.push(yield* nested(this.#at(property.initializer, rest, walk)));
      } else if (isShorthandPropertyAssignment(property)) {
        found.push(yield* nested(this.#symbol(yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(property), rest, walk)));
      } else if (isSpreadAssignment(property)) {
        found.push(yield* nested(this.#at(property.expression, [VALUE, ...rest], walk)));
      } else {
        // A method or an accessor holds a value only a call computes.
        return null;
      }
    }
    return union(found);
  }

  // A name, a member or a call: its symbol's declarations, a member's object when no declaration holds a value, a
  // call's returns. Each (node, position) is computed once per settling round, and settled once for every ask (Walk).
  *#follow(node: Node, path: Path, walk: Walk): Deep<Texts> {
    const at = nodeKey(node);
    const asked = this.#keyOf(at, path);
    if (walk.settling !== null) {
      const grownTo = walk.settling.member.grown.get(asked);
      return this.#settled(walk, grownTo === undefined ? asked : this.#keyOf(at, grownTo));
    }
    // a grown position is asked as it is: it is no route's position, so no growth is read off it again
    const grown = grownPath(walk, at, path);
    if (grown !== null) {
      walk.cost.cuts += 1;
      walk.frames.at(-1)?.grown.set(asked, grown);
    }
    const target = grown ?? path;
    const key = grown === null ? asked : this.#keyOf(at, grown);
    walk.frames.at(-1)?.reads.add(key);
    const kept = this.#final.get(key);
    if (kept !== undefined) {
      walk.cost.memoHits += 1;
      return kept;
    }
    const met = walk.index.get(key);
    if (met !== undefined) {
      walk.cost.cuts += 1;
      leanOn(walk, met);
      walk.lowest = Math.min(walk.lowest, walk.met.get(key)?.low ?? met);
      // the search's value of a member is never read: its set's rounds compute every member afresh
      return [];
    }
    if (this.#pastPositionBound(node, target, key, walk)) {
      return null;
    }
    return yield* nested(this.#search(node, target, key, walk));
  }

  // Whether `node` at position `target` passed its bound, answering wide at `key`. Grown positions count per node across
  // every ask; other positions count per node per ask (POSITIONS_PER_NODE).
  #pastPositionBound(node: Node, target: Path, key: string, walk: Walk): boolean {
    const at = nodeKey(node);
    const counts = isGrown(target) || extendsOpen(walk, at, target) ? this.#positions : walk.positions;
    const searched = counts.get(at) ?? 0;
    if (searched >= POSITIONS_PER_NODE) {
      // wide, and nothing of it kept past the walk: a settling round reads it wide as the search answered it
      this.#bound(node);
      walk.wide.add(key);
      return true;
    }
    counts.set(at, searched + 1);
    return false;
  }

  // An answer's key: ids of its node and its position. A grown position spells long, and the search keeps the key of
  // every answer it met, read and settled, so each spelling is held once.
  #keyOf(at: string, path: Path): string {
    return `${String(this.#idOf(at))}|${String(this.#idOf(stepKey(path)))}`;
  }

  #idOf(spelling: string): number {
    const known = this.#ids.get(spelling);
    if (known !== undefined) {
      return known;
    }
    this.#kept += spelling.length;
    this.#ids.set(spelling, this.#ids.size);
    return this.#ids.size - 1;
  }

  // A member's value from the round before, else a settled answer, else wide when the search answered it past its
  // bound.
  #settled(walk: Walk, key: string): Texts {
    const round = walk.settling?.round ?? new Map<string, Texts>();
    if (round.has(key)) {
      return round.get(key) ?? null;
    }
    const kept = this.#final.get(key);
    if (kept !== undefined) {
      return kept;
    }
    if (walk.wide.has(key)) {
      return null;
    }
    throw new Error(`a settling round read ${key}, which the search never met`);
  }

  // Settle `key` for every ask, counting what it keeps.
  #keep(key: string, answer: Texts): void {
    if (!this.#final.has(key)) {
      this.#kept += key.length;
    }
    for (const { text } of answer ?? []) {
      this.#kept += text.length;
    }
    this.#final.set(key, answer);
  }

  *#search(node: Node, path: Path, key: string, walk: Walk): Deep<Texts> {
    const at = nodeKey(node);
    const prior = walk.open.get(at);
    const index = walk.searched;
    walk.searched += 1;
    const frame: Frame = { key, prior, path, index, low: index, via: walk.calls.at(-1) ?? null, reads: new Set(), grown: new Map(), byRounds: false };
    const call = isCallExpression(node);
    walk.index.set(key, index);
    walk.stack.push(key);
    walk.open.set(at, frame);
    walk.frames.push(frame);
    if (call) {
      walk.calls.push(at);
    }
    this.#step(walk);
    let answer: Texts;
    try {
      answer = this.#capped(yield* nested(this.#reach(node, path, walk)), node);
    } finally {
      if (call) {
        walk.calls.pop();
      }
      walk.frames.pop();
      if (prior === undefined) {
        walk.open.delete(at);
      } else {
        walk.open.set(at, prior);
      }
      leanOn(walk, frame.low);
    }
    walk.met.set(key, { node, path, reads: frame.reads, grown: frame.grown, byRounds: frame.byRounds, low: frame.low });
    if (frame.low < frame.index) {
      walk.cost.partial += 1;
      return answer;
    }
    const members = walk.stack.splice(walk.stack.indexOf(key));
    for (const member of members) {
      walk.index.delete(member);
    }
    if (members.length === 1 && !frame.reads.has(key)) {
      walk.cost.final += 1;
      walk.met.delete(key);
      this.#keep(key, answer);
      return answer;
    }
    walk.cost.partial += 1;
    const settled = yield* nested(this.#settle(members, walk));
    return settled.get(key) ?? null;
  }

  // One strongly connected set's answers, from none (Walk).
  *#settle(members: readonly string[], walk: Walk): Deep<ReadonlyMap<string, Texts>> {
    walk.cost.set = Math.max(walk.cost.set, members.length);
    const mets = new Map(
      members.map((member) => {
        const met = walk.met.get(member);
        if (met === undefined) {
          throw new Error(`${member} settles with a set the search never met it in`);
        }
        return [member, met] as const;
      }),
    );
    const readers = new Map<string, string[]>(members.map((member) => [member, []]));
    for (const [member, { reads }] of mets) {
      for (const read of reads) {
        readers.get(read)?.push(member);
      }
    }
    const byRounds = [...mets.values()].some((met) => met.byRounds);
    const computed = (byRounds ? null : yield* nested(this.#worked(mets, readers, walk))) ?? (yield* nested(this.#rounds(mets, readers, walk)));
    // the order a member's texts arrive in follows the order its set was computed in, which follows the ask that entered
    // it: each answer keeps one order, so a spelling built from it is the same whichever ask ran first
    const settled = new Map([...computed].map(([member, texts]) => [member, texts === null ? null : texts.toSorted(byText)] as const));
    for (const member of members) {
      this.#keep(member, settled.get(member) ?? null);
      walk.met.delete(member);
    }
    return settled;
  }

  // A set no template builds texts in: each member is a union of what it reads and holds, so its least answer is what
  // the rounds reach, along routes no longer than the set. A member is computed again only when an answer it reads
  // changed, with the answers as they stand, latest discovered first, so one pass carries a text round a ring. Null
  // when the members computed more often than the rounds would compute them.
  *#worked(mets: ReadonlyMap<string, Met>, readers: ReadonlyMap<string, readonly string[]>, walk: Walk): Deep<ReadonlyMap<string, Texts> | null> {
    const values = new Map<string, Texts>([...mets.keys()].map((member) => [member, []]));
    const queue = [...mets.keys()];
    const queued = new Set(queue);
    let budget = mets.size * mets.size;
    for (let member = queue.pop(); member !== undefined; member = queue.pop()) {
      queued.delete(member);
      budget -= 1;
      if (budget < 0) {
        return null;
      }
      const before = values.get(member) ?? null;
      const value = yield* nested(this.#computed(member, mets, values, walk));
      if (textsKey(value) !== textsKey(before)) {
        values.set(member, value);
        for (const reader of readers.get(member) ?? []) {
          if (!queued.has(reader)) {
            queued.add(reader);
            queue.push(reader);
          }
        }
      }
    }
    return values;
  }

  // As many rounds as the set has members, each computing from the round before every member whose reads changed in it.
  *#rounds(mets: ReadonlyMap<string, Met>, readers: ReadonlyMap<string, readonly string[]>, walk: Walk): Deep<ReadonlyMap<string, Texts>> {
    let round: ReadonlyMap<string, Texts> = new Map([...mets.keys()].map((member) => [member, []]));
    let dirty: ReadonlySet<string> = new Set(mets.keys());
    for (let pass = 0; pass < mets.size && dirty.size > 0; pass += 1) {
      const next = new Map(round);
      const moved = new Set<string>();
      for (const member of dirty) {
        const value = yield* nested(this.#computed(member, mets, round, walk));
        next.set(member, value);
        if (textsKey(value) !== textsKey(round.get(member) ?? null)) {
          for (const reader of readers.get(member) ?? []) {
            moved.add(reader);
          }
        }
      }
      round = next;
      dirty = moved;
    }
    return round;
  }

  // One member computed from `values`.
  *#computed(member: string, mets: ReadonlyMap<string, Met>, values: ReadonlyMap<string, Texts>, walk: Walk): Deep<Texts> {
    const met = mets.get(member);
    if (met === undefined) {
      throw new Error(`${member} is no member of the set it settles in`);
    }
    walk.settling = { round: values, member: met };
    walk.cost.rounds += 1;
    this.#step(walk);
    walk.cost.partial += 1;
    try {
      return this.#capped(yield* nested(this.#reach(met.node, met.path, walk)), met.node);
    } finally {
      walk.settling = null;
    }
  }

  #step(walk: Walk): void {
    this.#steps += 1;
    walk.cost.steps += 1;
    if (walk.cost.steps === ASK_STEPS_WARNED) {
      this.#warn(
        `held ask over steps=${String(ASK_STEPS_WARNED)} at=${this.#lineOf(walk.asked)} open=${String(walk.stack.length)} set=${String(walk.cost.set)}`,
      );
    }
    if (walk.cost.steps > (this.#most?.cost.steps ?? 0)) {
      this.#most = walk;
    }
  }

  *#reach(node: Node, path: Path, walk: Walk): Deep<Texts> {
    if (isCallExpression(node)) {
      return yield* nested(this.#call(node, path, walk));
    }
    if (!(isIdentifier(node) || isPropertyAccessExpression(node) || isElementAccessExpression(node))) {
      return null;
    }
    const symbol = yield* resolvedSymbol(this.#world, node);
    if (isIdentifier(node)) {
      return yield* nested(this.#symbol(symbol, path, walk));
    }
    const held = yield* nested(this.#byRoundsIfOpen(this.#symbol(symbol, path, walk), walk));
    // the object is asked whatever the declarations hold, so a settling round reads only answers the search met (Walk)
    const object = yield* nested(this.#at(node.expression, [this.#memberStep(node), ...path], walk));
    return held ?? object;
  }

  // The step a member read takes into its object.
  #memberStep(node: PropertyAccessExpression | ElementAccessExpression): Step {
    if (isPropertyAccessExpression(node)) {
      return { kind: "property", name: node.name.text };
    }
    const index = node.argumentExpression;
    if (isNumericLiteral(index)) {
      return { kind: "index", at: Number(index.text) };
    }
    return isStringLiteral(index) ? { kind: "property", name: index.text } : ELEMENT;
  }

  *#symbol(symbol: NativeSymbol | undefined, path: Path, walk: Walk): Deep<Texts> {
    if (symbol === undefined || symbol.declarations.length === 0) {
      return null;
    }
    const found: Texts[] = [];
    for (const handle of symbol.declarations) {
      if (this.#world.fileOf(handle) === null) {
        return null;
      }
      const declaration = yield* handle.resolve.gen();
      found.push(declaration === undefined ? null : yield* nested(this.#declared(declaration, path, walk)));
    }
    return union(found);
  }

  *#declared(declaration: Node, path: Path, walk: Walk): Deep<Texts> {
    if (isVariableDeclaration(declaration) && isVariableDeclarationList(declaration.parent) && isForOfStatement(declaration.parent.parent)) {
      return yield* nested(this.#at(declaration.parent.parent.expression, [ELEMENT, ...path], walk));
    }
    if ((isVariableDeclaration(declaration) || isPropertyAssignment(declaration) || isEnumMember(declaration)) && declaration.initializer !== undefined) {
      return yield* nested(this.#at(declaration.initializer, path, walk));
    }
    if (isParameterDeclaration(declaration)) {
      return yield* nested(this.#parameter(declaration, path, walk));
    }
    if (isBindingElement(declaration)) {
      return yield* nested(this.#binding(declaration, path, walk));
    }
    return null;
  }

  // A destructured binding holds the value at its place in what the pattern destructures.
  *#binding(
    element: Node & { readonly parent: Node; readonly propertyName?: Node | undefined; readonly name?: Node | undefined },
    path: Path,
    walk: Walk,
  ): Deep<Texts> {
    const pattern = element.parent;
    let step: Step;
    if (isArrayBindingPattern(pattern)) {
      step = { kind: "index", at: pattern.elements.findIndex((candidate) => sameNode(candidate, element)) };
    } else {
      const name = nameText(element.propertyName ?? element.name);
      if (name === null) {
        return null;
      }
      step = { kind: "property", name };
    }
    const holder = pattern.parent;
    return yield* nested(this.#declared(holder, [step, ...path], walk));
  }

  // A parameter holds its default and what each caller hands it at its index; a list method's callback is handed
  // each element of the receiver.
  *#parameter(parameter: Node & { readonly parent: Node; readonly initializer?: Expression | undefined }, path: Path, walk: Walk): Deep<Texts> {
    const fn = parameter.parent;
    if (!isFunctionLike(fn)) {
      return null;
    }
    const index = fn.parameters.findIndex((candidate) => sameNode(candidate, parameter));
    const found: Texts[] = parameter.initializer === undefined ? [] : [yield* nested(this.#at(parameter.initializer, path, walk))];
    const handed = inPageArgument(fn, libraryNames(this.#world));
    if (handed !== undefined) {
      return index === fn.parameters.length - 1 ? union([...found, yield* nested(this.#at(handed, path, walk))]) : null;
    }
    const receiver = callbackReceiver(fn, libraryNames(this.#world));
    if (receiver !== undefined) {
      return index === 0 ? union([...found, yield* nested(this.#at(receiver, [ELEMENT, ...path], walk))]) : null;
    }
    const held = [...found, ...(yield* nested(this.#arguments(fn, index, path, walk)))];
    // A parameter no caller hands a value and with no default holds what an outside caller passes.
    return held.length === 0 ? null : union(held);
  }

  *#arguments(fn: FunctionLike, index: number, path: Path, walk: Walk): Deep<readonly Texts[]> {
    const found: Texts[] = [];
    for (const { name, call: caller } of yield* this.#world.callUsagesOf(fn)) {
      const argument = handedAt({ name, caller }, fn, index, libraryNames(this.#world));
      found.push(argument === undefined ? null : yield* nested(this.#at(argument, path, walk)));
    }
    return [...found, ...(yield* nested(this.#recordCalls(fn, index, path, walk)))];
  }

  // A function a record holds by key is also called through the record by a computed key (`READERS[kind](...)`), a
  // call no reference to the property names: each such call on the record's holder hands it its arguments.
  *#recordCalls(fn: FunctionLike, index: number, path: Path, walk: Walk): Deep<readonly Texts[]> {
    const holder = recordHolder(fn);
    if (holder === undefined) {
      return [];
    }
    const world = this.#world;
    const groups = yield* world.referencedSymbolsOf(holder);
    const found: Texts[] = [];
    for (const handle of groups.flatMap((group) => group.references)) {
      const reference = world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
      const access = reference?.parent;
      const call = access?.parent;
      if (
        access !== undefined &&
        isElementAccessExpression(access) &&
        sameNode(access.expression, reference) &&
        call !== undefined &&
        isCallExpression(call) &&
        sameNode(call.expression, access)
      ) {
        const argument = call.arguments[index];
        found.push(argument === undefined ? null : yield* nested(this.#at(argument, path, walk)));
      }
    }
    return found;
  }

  // A call: a list method carries the path through its receiver or its callback's returns, a Map's `get` asks the
  // values of the Map, any other call its callee's returns.
  *#call(call: Expression & { readonly expression: Expression; readonly arguments: NodeArray<Expression> }, path: Path, walk: Walk): Deep<Texts> {
    const callee = call.expression;
    if (isPropertyAccessExpression(callee)) {
      const listed = yield* nested(this.#listCall(callee, call.arguments[0], path, walk));
      if (listed !== undefined) {
        return listed;
      }
    }
    return yield* nested(this.#returns(callee, path, walk));
  }

  // A list method's answer, or undefined when the method is none of them or a `get` finds no Map.
  *#listCall(callee: PropertyAccessExpression, callback: Expression | undefined, path: Path, walk: Walk): Deep<Texts | undefined> {
    const method = callee.name.text;
    const receiver = callee.expression;
    const values =
      isIdentifier(receiver) && receiver.text === OBJECT && libraryNames(this.#world).declaredBy(receiver, PLATFORM) ? OBJECT_VALUES.get(method) : undefined;
    if (values !== undefined) {
      return yield* nested(this.#objectValues(values, callback, path, walk));
    }
    if (method === "map" || method === "flatMap") {
      return yield* nested(this.#mapped(callback, method === "map" ? path.slice(1) : path, path[0]?.kind === "element", walk));
    }
    if (SAME_ELEMENTS.has(method)) {
      return yield* nested(this.#at(receiver, path, walk));
    }
    if (ONE_ELEMENT.has(method)) {
      return yield* nested(this.#at(receiver, [ELEMENT, ...path], walk));
    }
    if (method === GET) {
      // no set needs its rounds for this fallback: a Map whose values the walk reads has the lib's bodiless `get`, which
      // returns nothing, so `held` never gives way to a `returned` that holds texts
      const held = yield* nested(this.#at(receiver, [{ kind: "map-value" }, ...path], walk));
      // asked whatever the Map holds, so a settling round reads only answers the search met (Walk)
      const returned = yield* nested(this.#returns(callee, path, walk));
      return held ?? returned;
    }
    return undefined;
  }

  // An `Object.entries` or `Object.values` list holds the object's property values where the path asks for one.
  *#objectValues(values: Path, object: Expression | undefined, path: Path, walk: Walk): Deep<Texts> {
    const asksValue = values.every((step, index) => {
      const asked = path[index];
      return asked !== undefined && asked.kind === step.kind && (step.kind !== "index" || (asked.kind === "index" && asked.at === step.at));
    });
    return object === undefined || !asksValue ? null : yield* nested(this.#at(object, [VALUE, ...path.slice(values.length)], walk));
  }

  *#returns(callee: Expression, path: Path, walk: Walk): Deep<Texts> {
    const symbol = yield* resolvedSymbol(this.#world, callee);
    if (symbol === undefined || symbol.declarations.length === 0) {
      return null;
    }
    const found: Texts[] = [];
    for (const handle of symbol.declarations) {
      const declaration = this.#world.fileOf(handle) === null ? undefined : yield* handle.resolve.gen();
      const fn = declaration !== undefined && isVariableDeclaration(declaration) ? declaration.initializer : declaration;
      // A signature with no body (an overload, a declaration) returns what its implementation does, which it does not show.
      if (fn === undefined || !isFunctionLike(fn) || fn.body === undefined) {
        return null;
      }
      for (const returned of returnsOf(fn)) {
        found.push(yield* nested(this.#at(returned, path, walk)));
      }
    }
    return union(found);
  }

  // A list built by `map` or `flatMap` holds its callback's returns at the rest of the path.
  *#mapped(callback: Expression | undefined, rest: Path, element: boolean, walk: Walk): Deep<Texts> {
    if (!element || callback === undefined || !isFunctionLike(callback)) {
      return null;
    }
    const found: Texts[] = [];
    for (const returned of returnsOf(callback)) {
      found.push(yield* nested(this.#at(returned, rest, walk)));
    }
    return union(found);
  }
}
