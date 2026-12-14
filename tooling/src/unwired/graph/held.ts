// The texts a string expression can take, followed through the checker for the DOM-hook pass (./dom.ts). A value is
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
// A walk ends on its seen-set, never on a depth (Walk). A literal a walk reaches is marked reached, whether or not a
// literal type already answered, so a whole data-* string no site reaches is known. A wide part answers null: it can
// hold any name; an empty answer, and a literal that is not a string, hold none.
import type { CallExpression, Expression, Node, NodeArray, PropertyAccessExpression } from "@typescript/native/ast";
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
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import type { FunctionLike, NativeWorld } from "../native.ts";
import { isFunctionLike, nodeKey, resolvedSymbol, returnsOf, sameNode } from "../native.ts";
import type { Library, LibraryNames } from "./library-names.ts";
import { ELEMENT_CALLBACKS, IN_PAGE, libraryNames, MAP, OBJECT, PLATFORM, PLAYWRIGHT_CORE } from "./library-names.ts";
import { literalValues } from "./state.ts";

/** A text a string expression can take: one name; a head, `open`, when a span past it is wide; or a template whose
 *  spans each hold a finite list, `parts`, whose names are every pick of one alternative per part. A template is never
 *  multiplied out: its names are as many as the product of its lists, so ./patterns.ts matches it part by part. */
export interface Text {
  readonly text: string;
  readonly open: boolean;
  readonly parts?: readonly Part[];
}

/** One part of a template: fixed text, or the alternatives a span holds. */
type Part = string | readonly Text[];

/** What an expression can hold, or null when the checker holds it only as a wide type. */
export type Texts = readonly Text[] | null;

// One step into a value: any element of a list, one index of a tuple, one property, the value of a Map's entries, or
// the value of any property of an object.
type Step =
  | { readonly kind: "element" }
  | { readonly kind: "index"; readonly at: number }
  | { readonly kind: "property"; readonly name: string }
  | { readonly kind: "map-value" }
  | { readonly kind: "value" };
type Path = readonly Step[];

const ELEMENT: Step = { kind: "element" };
const VALUE: Step = { kind: "value" };
// A Map entry is a `[key, value]` pair.
const ENTRY_VALUE: Step = { kind: "index", at: 1 };
// One ask's walk. A node's answer depends on the node and the position asked inside its value, never on the route to
// it, so each (node, position) is answered once and reused. A node asked again while its answer is open, at the same
// position or one that only grew in front of it, and entered through the same call, is a cycle. A node reached again
// through another call site is no recursion: the second call can hand it other values, so it is walked. Each ask owns
// its walk: the asks of one batch run interleaved, so an open node of one ask is no cycle of another.
//
// An answer is final (HeldTexts.#final, shared by every ask) when a fresh walk from its node would give it again: when
// every cycle its walk cut was cut at a frame the answer's own walk opened, never at one an outer frame of the ask held
// open (a frame's `low`, as in Tarjan's strongly connected components). An answer that leaned on an outer open frame, or
// on such an answer, is partial: kept for its own ask alone. A final answer carries the nodes of its cycle, and a walk
// that holds one of them open walks it afresh, whether this ask or an earlier one settled it: served whole, it would
// unroll the walk's cycle one level past where the walk cuts, so an answer would depend on the order of the asks and of
// the branches inside one.
interface Walk {
  // The partial answers this ask settled.
  readonly answers: Map<string, Texts>;
  readonly open: Map<string, readonly Frame[]>;
  // The open frames, outermost first.
  readonly frames: Frame[];
  // The nodes whose answers are computed and not yet closed into a kept answer's cycle, in the order they opened.
  readonly stack: string[];
  // The open call expressions, innermost last: the call a frame opened under is the one it was entered through.
  readonly calls: string[];
  // The partial answers, each with the frame it leaned on: null when that frame has closed.
  readonly partial: Map<string, Frame | null>;
  readonly cost: AskCost;
}

interface Frame {
  readonly path: Path;
  readonly depth: number;
  // Where this frame's node sits on its walk's stack: the stack above it is its cycle once it closes as a root.
  readonly stackAt: number;
  // The innermost open call this frame was entered through; null outside every call.
  readonly via: string | null;
  // The shallowest open frame a cut below this one leaned on.
  low: number;
}

/** What one ask cost: the answers its walk computed, the cycles it cut, how many of its answers were final and how
 *  many partial, and how many answers an earlier ask had already kept. */
export interface AskCost {
  steps: number;
  cuts: number;
  final: number;
  partial: number;
  memoHits: number;
}

const newWalk = (): Walk => ({
  answers: new Map(),
  open: new Map(),
  frames: [],
  stack: [],
  calls: [],
  partial: new Map(),
  cost: { steps: 0, cuts: 0, final: 0, partial: 0, memoHits: 0 },
});

// The open frame's answer leaned on the frame at `depth`; -1 is a context no open frame holds now, so no answer above
// it is final.
function leanOn(walk: Walk, depth: number): void {
  const top = walk.frames.at(-1);
  if (top !== undefined) {
    top.low = Math.min(top.low, depth);
  }
}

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
  // The answers a fresh walk from their node gives again, shared by every ask, each with the nodes of its cycle (Walk).
  readonly #final = new Map<string, { readonly answer: Texts; readonly cycle: readonly string[] }>();
  #steps = 0;
  #asks = 0;
  // Under measurement: each ask's cost by the node asked.
  readonly #measure: boolean;
  readonly #costs = new Map<Node, AskCost>();

  constructor(world: NativeWorld) {
    this.#world = world;
    this.#measure = world.timed;
    world.gauges.set("held steps", () => this.#steps);
    world.gauges.set("held asks", () => this.#asks);
  }

  /** What the ask of `node` cost, when the world measures itself. */
  costOf(node: Node): AskCost | undefined {
    return this.#costs.get(node);
  }

  /** How many answers the asks kept for each other. */
  get finalAnswers(): number {
    return this.#final.size;
  }

  /** How many (node, position) answers the asks computed: the work the walk did, which its memo bounds. */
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

  /** The texts `node` can take. */
  *texts(node: Node): APIRequestGenerator<Texts> {
    const walk = this.#ask(node);
    return yield* this.#at(node, [], walk);
  }

  /** The texts any element of the list `node` holds; a shorthand property asks the binding it names. */
  *elements(node: Node): APIRequestGenerator<Texts> {
    const walk = this.#ask(node);
    if (isShorthandPropertyAssignment(node)) {
      return yield* this.#symbol(yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(node), [ELEMENT], walk);
    }
    return yield* this.#at(node, [ELEMENT], walk);
  }

  #ask(node: Node): Walk {
    this.#asks += 1;
    const walk = newWalk();
    if (this.#measure) {
      this.#costs.set(node, walk.cost);
    }
    return walk;
  }

  *#at(node: Node, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    if (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node) || isNonNullExpression(node)) {
      return yield* this.#at(node.expression, path, walk);
    }
    if (isConditionalExpression(node)) {
      return union([yield* this.#at(node.whenTrue, path, walk), yield* this.#at(node.whenFalse, path, walk)]);
    }
    if (isBinaryExpression(node) && (node.operatorToken.kind === SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === SyntaxKind.BarBarToken)) {
      return union([yield* this.#at(node.left, path, walk), yield* this.#at(node.right, path, walk)]);
    }
    if (holdsNoText(node)) {
      return [];
    }
    if (path.length === 0) {
      return yield* this.#whole(node, walk);
    }
    if (isArrayLiteralExpression(node)) {
      return yield* this.#inList(node.elements, path, walk);
    }
    if (isObjectLiteralExpression(node)) {
      return yield* this.#inObject(node.properties, path, walk);
    }
    if (
      isNewExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === MAP &&
      libraryNames(this.#world).declaredBy(node.expression, PLATFORM) &&
      path[0]?.kind === "map-value"
    ) {
      const [entries] = node.arguments ?? [];
      return entries === undefined ? null : yield* this.#at(entries, [ELEMENT, ENTRY_VALUE, ...path.slice(1)], walk);
    }
    return yield* this.#follow(node, path, walk);
  }

  // A value asked for whole: a literal, a template, a literal type, else what its declarations hold. The declarations
  // are walked even when the type answered, so the literals they hold are reached.
  *#whole(node: Node, walk: Walk): APIRequestGenerator<Texts> {
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      this.#reached.add(nodeKey(node));
      return [{ text: node.text, open: false }];
    }
    if (isTemplateExpression(node)) {
      return yield* this.#template(node.head.text, node.templateSpans, walk);
    }
    const { checker } = this.#world;
    const typed = yield* literalValues(yield* checker.getTypeAtLocation.gen(node));
    const held = yield* this.#follow(node, [], walk);
    return typed === null ? held : typed.map((text) => ({ text, open: false }));
  }

  *#template(
    head: string,
    spans: readonly { readonly expression: Expression; readonly literal: { readonly text: string } }[],
    walk: Walk,
  ): APIRequestGenerator<Texts> {
    const parts: Part[] = [head];
    const fixed = (text: string): void => {
      const last = parts.at(-1);
      if (typeof last === "string") {
        parts[parts.length - 1] = `${last}${text}`;
      } else {
        parts.push(text);
      }
    };
    for (const span of spans) {
      const answer = yield* this.#at(span.expression, [], walk);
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
    return parts.length === 1 && typeof whole === "string" ? [{ text: whole, open: false }] : [{ text: spelled(parts), open: false, parts }];
  }

  *#inList(elements: readonly Node[], [step, ...rest]: Path, walk: Walk): APIRequestGenerator<Texts> {
    if (step?.kind === "index") {
      const before = elements.slice(0, step.at + 1);
      const element = elements[step.at];
      return element === undefined || before.some(isSpreadElement) ? null : yield* this.#at(element, rest, walk);
    }
    if (step?.kind !== "element") {
      return null;
    }
    const found: Texts[] = [];
    for (const element of elements) {
      found.push(isSpreadElement(element) ? yield* this.#at(element.expression, [ELEMENT, ...rest], walk) : yield* this.#at(element, rest, walk));
    }
    return union(found);
  }

  // A property of an object literal: its own assignment, a shorthand's value, else the spreads that may carry it.
  *#inObject(properties: readonly Node[], [step, ...rest]: Path, walk: Walk): APIRequestGenerator<Texts> {
    // An object read by a key the code computes reads any of its properties.
    if (step?.kind === "value" || step?.kind === "element") {
      return yield* this.#everyValue(properties, rest, walk);
    }
    if (step?.kind !== "property") {
      return null;
    }
    for (const property of properties.toReversed()) {
      if (isPropertyAssignment(property) && nameText(property.name) === step.name) {
        return yield* this.#at(property.initializer, rest, walk);
      }
      if (isShorthandPropertyAssignment(property) && nameText(property.name) === step.name) {
        const symbol = yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(property);
        return yield* this.#symbol(symbol, rest, walk);
      }
    }
    const spreads = properties.filter(isSpreadAssignment);
    const found: Texts[] = [];
    for (const spread of spreads) {
      found.push(yield* this.#at(spread.expression, [step, ...rest], walk));
    }
    return union(found);
  }

  // Any property's value: each assignment, each shorthand's value and each spread's values.
  *#everyValue(properties: readonly Node[], rest: Path, walk: Walk): APIRequestGenerator<Texts> {
    const found: Texts[] = [];
    for (const property of properties) {
      if (isPropertyAssignment(property)) {
        found.push(yield* this.#at(property.initializer, rest, walk));
      } else if (isShorthandPropertyAssignment(property)) {
        found.push(yield* this.#symbol(yield* this.#world.checker.getShorthandAssignmentValueSymbol.gen(property), rest, walk));
      } else if (isSpreadAssignment(property)) {
        found.push(yield* this.#at(property.expression, [VALUE, ...rest], walk));
      } else {
        // A method or an accessor holds a value only a call computes.
        return null;
      }
    }
    return union(found);
  }

  // A name, a member or a call: its symbol's declarations, a member's object when no declaration holds a value, a
  // call's returns.
  //
  // A walk ends on its seen-set, never on a depth: a cycle adds no text the walk's other branches do not already hold.
  *#follow(node: Node, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    const at = nodeKey(node);
    const key = `${at}|${JSON.stringify(path)}`;
    const known = this.#known(walk, key);
    if (known !== undefined) {
      return known;
    }
    const open = walk.open.get(at) ?? [];
    const via = walk.calls.at(-1) ?? null;
    const cut = open.filter((earlier) => earlier.via === via && endsWith(path, earlier.path));
    if (cut.length > 0) {
      walk.cost.cuts += 1;
      leanOn(walk, Math.max(...cut.map(({ depth }) => depth)));
      return [];
    }
    const frame: Frame = { path, depth: walk.frames.length, low: walk.frames.length, stackAt: walk.stack.length, via };
    const call = isCallExpression(node);
    walk.open.set(at, [...open, frame]);
    walk.frames.push(frame);
    walk.stack.push(at);
    if (call) {
      walk.calls.push(at);
    }
    this.#steps += 1;
    walk.cost.steps += 1;
    try {
      const answer = yield* this.#reach(node, path, walk);
      if (frame.low >= frame.depth) {
        walk.cost.final += 1;
        this.#final.set(key, { answer, cycle: walk.stack.splice(frame.stackAt) });
      } else {
        walk.cost.partial += 1;
        walk.answers.set(key, answer);
        walk.partial.set(key, walk.frames[frame.low] ?? null);
      }
      return answer;
    } finally {
      if (call) {
        walk.calls.pop();
      }
      walk.frames.pop();
      walk.open.set(at, open);
      leanOn(walk, frame.low);
    }
  }

  // A settled answer: a final one no open frame's node shares a cycle with, else a partial one this ask kept while the
  // frame it leaned on is still open, which leans its reader on that frame. A partial answer whose frame closed was cut
  // against a context that is gone, so it is walked afresh in the present one.
  #known(walk: Walk, key: string): Texts | undefined {
    const kept = this.#final.get(key);
    if (kept !== undefined && !kept.cycle.some((node) => (walk.open.get(node)?.length ?? 0) > 0)) {
      walk.cost.memoHits += 1;
      return kept.answer;
    }
    const leaned = walk.partial.get(key);
    if (leaned === undefined || leaned === null || walk.frames[leaned.depth] !== leaned) {
      return undefined;
    }
    leanOn(walk, leaned.depth);
    return walk.answers.get(key);
  }

  *#reach(node: Node, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    if (isCallExpression(node)) {
      return yield* this.#call(node, path, walk);
    }
    if (!(isIdentifier(node) || isPropertyAccessExpression(node) || isElementAccessExpression(node))) {
      return null;
    }
    const symbol = yield* resolvedSymbol(this.#world, node);
    const held = yield* this.#symbol(symbol, path, walk);
    if (held !== null || isIdentifier(node)) {
      return held;
    }
    if (isPropertyAccessExpression(node)) {
      return yield* this.#at(node.expression, [{ kind: "property", name: node.name.text }, ...path], walk);
    }
    const index = node.argumentExpression;
    let step: Step = ELEMENT;
    if (isNumericLiteral(index)) {
      step = { kind: "index", at: Number(index.text) };
    } else if (isStringLiteral(index)) {
      step = { kind: "property", name: index.text };
    }
    return yield* this.#at(node.expression, [step, ...path], walk);
  }

  *#symbol(symbol: NativeSymbol | undefined, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    if (symbol === undefined || symbol.declarations.length === 0) {
      return null;
    }
    const found: Texts[] = [];
    for (const handle of symbol.declarations) {
      if (this.#world.fileOf(handle) === null) {
        return null;
      }
      const declaration = yield* handle.resolve.gen();
      found.push(declaration === undefined ? null : yield* this.#declared(declaration, path, walk));
    }
    return union(found);
  }

  *#declared(declaration: Node, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    if (isVariableDeclaration(declaration) && isVariableDeclarationList(declaration.parent) && isForOfStatement(declaration.parent.parent)) {
      return yield* this.#at(declaration.parent.parent.expression, [ELEMENT, ...path], walk);
    }
    if ((isVariableDeclaration(declaration) || isPropertyAssignment(declaration) || isEnumMember(declaration)) && declaration.initializer !== undefined) {
      return yield* this.#at(declaration.initializer, path, walk);
    }
    if (isParameterDeclaration(declaration)) {
      return yield* this.#parameter(declaration, path, walk);
    }
    if (isBindingElement(declaration)) {
      return yield* this.#binding(declaration, path, walk);
    }
    return null;
  }

  // A destructured binding holds the value at its place in what the pattern destructures.
  *#binding(
    element: Node & { readonly parent: Node; readonly propertyName?: Node | undefined; readonly name?: Node | undefined },
    path: Path,
    walk: Walk,
  ): APIRequestGenerator<Texts> {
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
    return yield* this.#declared(holder, [step, ...path], walk);
  }

  // A parameter holds its default and what each caller hands it at its index; a list method's callback is handed
  // each element of the receiver.
  *#parameter(parameter: Node & { readonly parent: Node; readonly initializer?: Expression | undefined }, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    const fn = parameter.parent;
    if (!isFunctionLike(fn)) {
      return null;
    }
    const index = fn.parameters.findIndex((candidate) => sameNode(candidate, parameter));
    const found: Texts[] = parameter.initializer === undefined ? [] : [yield* this.#at(parameter.initializer, path, walk)];
    const handed = inPageArgument(fn, libraryNames(this.#world));
    if (handed !== undefined) {
      return index === fn.parameters.length - 1 ? union([...found, yield* this.#at(handed, path, walk)]) : null;
    }
    const receiver = callbackReceiver(fn, libraryNames(this.#world));
    if (receiver !== undefined) {
      return index === 0 ? union([...found, yield* this.#at(receiver, [ELEMENT, ...path], walk)]) : null;
    }
    const held = [...found, ...(yield* this.#arguments(fn, index, path, walk))];
    // A parameter no caller hands a value and with no default holds what an outside caller passes.
    return held.length === 0 ? null : union(held);
  }

  *#arguments(fn: FunctionLike, index: number, path: Path, walk: Walk): APIRequestGenerator<readonly Texts[]> {
    const found: Texts[] = [];
    for (const { name, call: caller } of yield* this.#world.callUsagesOf(fn)) {
      const argument = handedAt({ name, caller }, fn, index, libraryNames(this.#world));
      found.push(argument === undefined ? null : yield* this.#at(argument, path, walk));
    }
    return [...found, ...(yield* this.#recordCalls(fn, index, path, walk))];
  }

  // A function a record holds by key is also called through the record by a computed key (`READERS[kind](...)`), a
  // call no reference to the property names: each such call on the record's holder hands it its arguments.
  *#recordCalls(fn: FunctionLike, index: number, path: Path, walk: Walk): APIRequestGenerator<readonly Texts[]> {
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
        found.push(argument === undefined ? null : yield* this.#at(argument, path, walk));
      }
    }
    return found;
  }

  // A call: a list method carries the path through its receiver or its callback's returns, a Map's `get` asks the
  // values of the Map, any other call its callee's returns.
  *#call(
    call: Expression & { readonly expression: Expression; readonly arguments: NodeArray<Expression> },
    path: Path,
    walk: Walk,
  ): APIRequestGenerator<Texts> {
    const callee = call.expression;
    if (isPropertyAccessExpression(callee)) {
      const listed = yield* this.#listCall(callee, call.arguments[0], path, walk);
      if (listed !== undefined) {
        return listed;
      }
    }
    return yield* this.#returns(callee, path, walk);
  }

  // A list method's answer, or undefined when the method is none of them or a `get` finds no Map.
  *#listCall(callee: PropertyAccessExpression, callback: Expression | undefined, path: Path, walk: Walk): APIRequestGenerator<Texts | undefined> {
    const method = callee.name.text;
    const receiver = callee.expression;
    const values =
      isIdentifier(receiver) && receiver.text === OBJECT && libraryNames(this.#world).declaredBy(receiver, PLATFORM) ? OBJECT_VALUES.get(method) : undefined;
    if (values !== undefined) {
      return yield* this.#objectValues(values, callback, path, walk);
    }
    if (method === "map" || method === "flatMap") {
      return yield* this.#mapped(callback, method === "map" ? path.slice(1) : path, path[0]?.kind === "element", walk);
    }
    if (SAME_ELEMENTS.has(method)) {
      return yield* this.#at(receiver, path, walk);
    }
    if (ONE_ELEMENT.has(method)) {
      return yield* this.#at(receiver, [ELEMENT, ...path], walk);
    }
    if (method === GET) {
      return (yield* this.#at(receiver, [{ kind: "map-value" }, ...path], walk)) ?? undefined;
    }
    return undefined;
  }

  // An `Object.entries` or `Object.values` list holds the object's property values where the path asks for one.
  *#objectValues(values: Path, object: Expression | undefined, path: Path, walk: Walk): APIRequestGenerator<Texts> {
    const asksValue = values.every((step, index) => {
      const asked = path[index];
      return asked !== undefined && asked.kind === step.kind && (step.kind !== "index" || (asked.kind === "index" && asked.at === step.at));
    });
    return object === undefined || !asksValue ? null : yield* this.#at(object, [VALUE, ...path.slice(values.length)], walk);
  }

  *#returns(callee: Expression, path: Path, walk: Walk): APIRequestGenerator<Texts> {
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
        found.push(yield* this.#at(returned, path, walk));
      }
    }
    return union(found);
  }

  // A list built by `map` or `flatMap` holds its callback's returns at the rest of the path.
  *#mapped(callback: Expression | undefined, rest: Path, element: boolean, walk: Walk): APIRequestGenerator<Texts> {
    if (!element || callback === undefined || !isFunctionLike(callback)) {
      return null;
    }
    const found: Texts[] = [];
    for (const returned of returnsOf(callback)) {
      found.push(yield* this.#at(returned, rest, walk));
    }
    return union(found);
  }
}
