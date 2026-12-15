// Flows: whole values handed into slots, and the member pairs they make. A read of a slot member reads the value member
// that filled it; a write of the value member fills the slot (analyse.ts carries both to a fixpoint). The flow-site
// model is the restated-port matcher's (tooling/src/eslint/port-ownership/restated-port.ts flowsAt), on this program.
//
// Owner rulings this module holds:
// - A value handed to an opaque slot (`unknown`, `any`, `object`, a type parameter, a slot naming none of its members)
//   escapes: every member it holds, all the way down, is sent (roles.ts states the escape ruling). A slot that is a
//   union of a type parameter and object arms (`T | Spliced`) takes an object value into its object arms, since no
//   concrete object is assignable to the type parameter; a value typed by a type parameter still escapes.
// - A slot member a library declares (an option a framework reads, a fetch init's `headers`) is a receiver naming the
//   field in its published declaration, so the value's same-named member is read, at any depth of the slot.
// - A union value fills its slot arm by arm, and a union slot is filled by whichever object arms the value lands in.
// - A value a library signature takes as a bare type parameter (`c.json<T>(object: T)`) is sent whole too.
// - A spread into an object literal copies; it never escapes.
// - A callee that assigns a member through its parameter (`round.settle.reason = r`, or through a binding destructured
//   from it) writes the object each caller handed in, so the argument's member at that path flows back from the
//   assigned member: the caller reads, after the call, what the callee wrote. An assignment through another binding
//   flows nothing back, and a member nothing assigns through pairs one way.
// - A list handed into a mutable `Array` slot pairs its element back too when code writes through the binding that
//   holds that slot (`into.push(row)` on the parameter `into`, `ctx.rows.push(row)` on the member `rows`): the write
//   lands in the caller's list. A push into another binding of the same list type pairs nothing back, and a readonly
//   list, a tuple and an unwritten list pair forward only.
// - The operands of `??` and `||` each fill the slot, as a conditional's branches do; the left one without its null
//   and undefined, as it fills the slot only when it holds a value.
// - A slot with a string index signature pairs the members it names; the value's other members escape with it. A
//   literal key read through such a slot's type in the same file (`line["done"]`) reads the handed values' members of
//   that name, at any depth: it cannot tell two values handed into one type apart.
// - Two instances of one generic pair their type arguments by each type parameter's variance (variance.ts): a parameter
//   used only where a value comes out (`Box<T>`'s `value: T`) pairs forward, one used only where a value goes in
//   (`Options<V>`'s `mutationFn: (vars: V) => …`) pairs backward, one used both ways pairs both ways, and one never used
//   (a phantom `Token<A>`) pairs forward.
// - A write into a global our own `declare global` declares publishes the value on the dev bridge, which snap's `--eval`
//   drives read outside the program, so every member the published value holds and every member the global's declared
//   type names is read, its function members' returns walked too, and nothing is sent (D360). Where the declared type
//   types a method's return wide (`snap(): Record<string, unknown>`), the members of what the published body returns
//   are read, and every member of an argument a published method takes is written, since the agent fills it.
// - No whole-value walk goes into the platform's global object, `globalThis`, `window` or `self`, however it is held: the
//   platform holds every global already, and a global published on it is read by the publish.
// - A spread fills the literal's slot with its members, less each key the literal sets after it.
// - An escape names every destination its chase reaches, not only the first: a value one path logs and another returns
//   unseen is both logged and unclassified.
// - A whole value handed to a slot naming members of ours its type lacks is traced back to where its type still names
//   one (values.ts): that type fills the slot too, so a member a narrower type dropped reaches only the slots its own
//   value reaches.
// - An escape names where the value goes, chased from the value at the site that handed it on, at any depth of the walk
//   (open-sends.ts sendDestinations). Inside the provider backends a value no destination takes, or one sent on the
//   wire, is a provider send only when it, or the part of its site's literal a member path names, reaches a request the
//   backends make (open-sends.ts providerReach); elsewhere it is unclassified or stays wire.
//
// A call zod declares takes schema input, not a send: a builder's arguments are shapes (the schema itself, whose keys
// are the members of the type it satisfies, build.ts zodTwins), and a validator hands its input to no receiver but the
// schema's own keys: a typed value a validator takes (`wire.safeParse(summary)`) fills the schema's `_input` as its slot,
// member by member, as a literal does (slots.ts validatedSlots), only where its site reads the parse's output. A site
// that reads only the verdict (a safe parse's `success` or `error`, a discarded parse's throw) reads the value's members
// the schema's own refine, superRefine or transform callbacks read, and no other; a site that reads neither takes
// nothing. A member only zod's own check touches is validation, not a product read. The exceptions are the calls whose
// argument is data parse returns as its output (ZOD_OUTPUT_VALUES): that value fills the output slot like any hand-off.

import type {
  AsExpression,
  CallExpression,
  Expression,
  Identifier,
  NewExpression,
  Node,
  ObjectLiteralExpression,
  ParenthesizedExpression,
  TypeAssertion,
} from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isExpressionStatement,
  isFunctionExpression,
  isFunctionLikeDeclaration,
  isFunctionTypeNode,
  isIdentifier,
  isLiteralExpression,
  isMethodDeclaration,
  isModuleDeclaration,
  isNewExpression,
  isNonNullExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  isTypeReferenceNode,
  isVariableDeclaration,
  isVoidExpression,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Checker, Symbol as NativeSymbol, Signature, Type, TypeReference } from "@typescript/native/sync";
import { all, IndexKind, TypeFlags } from "@typescript/native/sync";
import type { CastSyntax, OpaquePort } from "../../floor/shared-facts/cast-stand-ins.ts";
import { isStandIn, opaqueArm, platformGlobal as sharedPlatformGlobal } from "../../floor/shared-facts/cast-stand-ins.ts";
import { MODEL_READS } from "./boundaries.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { rowColumns } from "./drizzle-rows.ts";
import type { LibraryNames } from "./library-names.ts";
import {
  isGlobalScope,
  LIST_WRITES,
  libraryNames,
  PLATFORM,
  WEAK_COLLECTIONS,
  ZOD_CALLBACKS,
  ZOD_PACKAGE,
  ZOD_PARSES,
  ZOD_SAFE_DATA,
  ZOD_SAFE_PARSES,
} from "./library-names.ts";
import {
  constituents,
  declarationKeys,
  eachDescendant,
  Flight,
  hasFlag,
  isFunctionLike,
  platformMember,
  propertyNamed,
  returnsOf,
  sameNode,
  sameTextIn,
  slotProperties,
  walkNodes,
} from "./native.ts";
import type { Chase, ChaseScope, Crossing, Destination, DoorCrossings, ProviderReach } from "./open-sends.ts";
import { assertedDestination, CHASE_STOPPED, identitySlot, joinChases, providerReach, sendChase } from "./open-sends.ts";
import { tracing } from "./options.ts";
import { allOf, answer, keyText, symbolsAtOf, typesAtOf, unwrap } from "./resolve.ts";
import type { FileSites, FlowSite, HandedWhole } from "./sites.ts";
import { branchesOf, isDeclKey } from "./sites.ts";
import { schemaInput } from "./slots.ts";
import { libraryNarrowingsOf, subtypeSupplies } from "./stand-ins.ts";
import type { GraphState } from "./state.ts";
import { isPrimitive, UNCLASSIFIED } from "./state.ts";
import type { TraceRequest } from "./values.ts";
import { TRACE_COUNTS, ValueTracer } from "./values.ts";
import { Variances } from "./variance.ts";
import { isProduction } from "./worlds.ts";

// A slot type and the value type that fills it.
interface TypePair {
  readonly slot: Type;
  readonly value: Type;
}

/** A slot and value pair, with the position of the code that made it: the roles the pair gives are recorded there.
 *  `whole` marks a pair whose value is the site's own value, not a part the walk reached below it; `elements` marks one
 *  whose value is the site's own value's elements that many lists down, as a list's arm is still that list. */
export interface FlowPair extends TypePair {
  readonly site: number;
  readonly whole?: boolean;
  readonly elements?: number;
  /** The member names from the site's own value down to this pair's value, where every step is a member pair. */
  readonly path?: readonly string[];
  /** The declarations of the binding the slot is: the parameter an argument lands in, the variable an initializer fills,
   *  the member a member pair fills. */
  readonly holder?: readonly DeclKey[];
}

// The file a link runs for and what the link reads of that file's sites.
interface LinkScope {
  readonly file: string;
  // The value types the file's door sends hold inside an option literal (`{ workerData: v }`), kept from escaping there.
  readonly heldTypes: ReadonlySet<number>;
  // The value each of the file's flow sites hands on, by the site's position: an escape found deeper in the walk is
  // chased from there.
  readonly siteNodes: ReadonlyMap<number, Node>;
  // The sites of the file's `satisfies` checks, each at its type node: a pair made there also carries reads to the slot.
  readonly checkSites: ReadonlySet<number>;
  readonly narrowSites: ReadonlySet<number>;
  // Whether this is the file's own walk, which alone records the hand-offs settle traces.
  readonly walking: boolean;
}

// A member path assigned through a parameter, and the declarations of the member assigned.
interface AssignedPath {
  readonly path: readonly string[];
  readonly slots: readonly DeclKey[];
}

/** A file's flow sites with what the checker says of each: the value type, the slot it fills and the binding holding it,
 *  and the sites whose slot a library infers from the value itself. Asked for a whole chunk of files in one batch. */
export interface FlowSiteAsks {
  readonly file: string;
  readonly sites: readonly (FlowSite & { readonly whole: Expression })[];
  readonly values: readonly (Type | undefined)[];
  readonly slots: ReadonlyMap<number, Type | undefined>;
  readonly inferred: ReadonlySet<number>;
  readonly holders: ReadonlyMap<number, readonly DeclKey[]>;
}

// A flow pair at its site in its file, linked by settle once every file is walked.
interface Filled extends FlowPair {
  readonly file: string;
}

// The step that put a pair on the flow walk's worklist: into a type argument, a list element or a union arm (each a part
// of the type it came from), or through a member, a parameter or a return (each able to reach a new instantiation).
// A `pushed` step is a list element's way back, kept for settle with the binding that holds the list.
const STEP_KINDS = ["root", "argument", "element", "arm", "member", "parameter", "return", "pushed"] as const;
type StepKind = (typeof STEP_KINDS)[number];
const SUBTERM_STEPS: ReadonlySet<StepKind> = new Set<StepKind>(["root", "argument", "element", "arm"]);

// A pair on the flow walk's worklist and the step that reached it, named by its index or member name.
interface Step extends TypePair {
  readonly at: { readonly kind: StepKind; readonly name: string };
  readonly holder?: readonly DeclKey[];
  /** The alias pairs entered on the way down, `slot alias>value alias`. */
  readonly aliases?: ReadonlySet<string>;
}

const ROOT_STEP: Step["at"] = { kind: "root", name: "" };
const NO_ALIASES: ReadonlySet<string> = new Set();

// The link's gauges. Every file's link runs in one batch, so levels, open, fresh and repeat sum over all of them; deepest,
// fresh most and repeat most are the largest one file's link reached. A link that does not converge shows a deepest that
// keeps growing; many files re-walking shared pairs show fresh and repeat growing while deepest stays small.
const LINK_GAUGE_KEYS = [
  "levels",
  "deepest",
  "open",
  "widest",
  "fresh",
  "freshMost",
  "repeat",
  "repeatMost",
  "operandWalks",
  "operandSteps",
  "operandWidest",
  "reentries",
  "memberMatches",
] as const;
type LinkGauge = (typeof LINK_GAUGE_KEYS)[number];

/** The flow link's heartbeat gauges, by the name each shows under. */
export const LINK_GAUGES: Readonly<Record<LinkGauge, string>> = {
  levels: "link levels",
  deepest: "link deepest",
  open: "link open",
  widest: "link widest",
  fresh: "link fresh",
  freshMost: "link fresh most",
  repeat: "link repeat",
  repeatMost: "link repeat most",
  operandWalks: "link operand walks",
  operandSteps: "link operand steps",
  operandWidest: "link operand widest",
  reentries: "link alias reentries",
  memberMatches: "link member matches",
};

// One slot and value pair's flow walk by its types alone (Flows.#operandWalkOf).
interface OperandWalk {
  readonly leaves: readonly { readonly pair: TypePair; readonly depth: number | undefined }[];
  readonly pushed: readonly { readonly holder: readonly DeclKey[]; readonly slot: Type; readonly value: Type }[];
}

// One slot and value pair's members matched by their types alone (Flows.#memberMatchOf).
interface MemberMatch {
  // A string-indexed slot's entry pairs, and the declarations an open entry escapes with; null for any other slot.
  readonly indexed: { readonly entries: readonly TypePair[]; readonly escaping: readonly DeclKey[] | null } | null;
  // The paired members and the unmatched ones a subtype supplies; an unpaired member with no supply is kept only in
  // `missing` when the tree declares it.
  readonly members: readonly MemberMatched[];
  // The slot members the value lacks that the tree declares, for the trace origins of values a value's type dropped.
  readonly missing: readonly NativeSymbol[];
}

// The members every object inherits from Object, and every callable or constructable value inherits from Function.
interface InheritedMembers {
  readonly object: ReadonlyMap<string, NativeSymbol>;
  readonly function: ReadonlyMap<string, NativeSymbol>;
}

// One slot member: the value's member of its name, whether the two pair (a member is not paired with itself), the
// declarations that flow between them, what a subtype writes where the value lacks it, and the member pair below.
interface MemberMatched {
  readonly member: NativeSymbol;
  readonly value: NativeSymbol | undefined;
  readonly paired: boolean;
  readonly slotDecls: readonly DeclKey[];
  readonly valueDecls: readonly DeclKey[];
  readonly supplied: readonly DeclKey[];
  readonly deeper: { readonly key: string; readonly pair: TypePair | null } | null;
}

// What a result shared across files is made once by, whichever file's walk asks first.
function* sharedOf<T>(flights: Map<string, Flight<T>>, key: string, start: () => APIRequestGenerator<T>): APIRequestGenerator<T> {
  return yield* flights.getOrInsertComputed(key, () => new Flight(start)).join();
}
const VALUE_ARM_STEP: Step["at"] = { kind: "arm", name: "value" };
const SLOT_ARM_STEP: Step["at"] = { kind: "arm", name: "" };
// How many of a traced walk's declarations its log line names.
const TRACE_TOP = 10;

// A type's alias instantiation by declarations: the alias's, then each argument's shape (argumentShape), or null for a
// type no alias names. Two levels of a recursive alias match only when their arguments are made of the same declarations,
// so an alias that swaps its arguments as it recurses (`Swap<A, B> = (Swap<B, A> | A)[]`) walks on to the level whose
// pairs repeat, and a nesting one (`Nest<T> = (Nest<Box<T>> | T)[]`) stops once its argument is the same wrapper again.
function* aliasOf(type: Type): APIRequestGenerator<string | null> {
  const alias = yield* type.getAliasSymbol.gen();
  if (alias === undefined) {
    return null;
  }
  const shapes = yield* allOf((yield* type.getAliasTypeArguments.gen()).map((argument) => argumentShape(argument)));
  return `${declarationKeys(alias).join(",")}<${shapes.join(";")}>`;
}

// A generic instantiation by declarations, as aliasOf keys an alias's: an alias instance, a reference to a generic
// interface or class with its arguments' shapes, or a union or intersection of them; null for a type no generic
// declaration instantiates, whose id names it across the walk.
function* instanceShape(checker: Checker, type: Type): APIRequestGenerator<string | null> {
  const alias = yield* aliasOf(type);
  if (alias !== null) {
    return alias;
  }
  if (type.isUnionType() || type.isIntersectionType()) {
    const arms = yield* allOf((yield* type.getTypes.gen()).map((arm) => instanceShape(checker, arm)));
    return arms.every((arm) => arm === null) ? null : `(${[...new Set(arms.map((arm) => arm ?? ""))].toSorted().join("|")})`;
  }
  const typeArguments = type.isTypeReference() ? yield* checker.getTypeArguments.gen(type) : [];
  if (typeArguments.length === 0) {
    return null;
  }
  const shapes = yield* allOf(typeArguments.map((argument) => argumentShape(argument)));
  return `${yield* declarationOf(type)}<${shapes.join(";")}>`;
}

// The instances a walk is below once it enters `shape`, and whether `shape` is one it is already below.
const withShape = (above: ReadonlySet<string>, shape: string | null | undefined): ReadonlySet<string> =>
  shape === null || shape === undefined ? above : new Set([...above, shape]);
const reenters = (above: ReadonlySet<string>, shape: string | null | undefined): boolean => shape !== null && shape !== undefined && above.has(shape);

// An alias argument by the declarations it is made of: a union's or an intersection's arms each by theirs, sorted, so the
// key ranges over the program's declarations and a recursion that keeps wrapping its argument repeats a key.
function* argumentShape(type: Type): APIRequestGenerator<string> {
  if (!(type.isUnionType() || type.isIntersectionType())) {
    return yield* declarationOf(type);
  }
  const arms = yield* allOf((yield* type.getTypes.gen()).map((arm) => argumentShape(arm)));
  return `(${[...new Set(arms)].toSorted().join("|")})`;
}

// A step's key on a walk's seen-set. A step into an argument, an element or an arm reaches a part of the type it came
// from, so that descent ends with the type and is keyed by it; a step through a member or a signature can reach a new
// instantiation every time, so it is keyed by the declarations it lands on.
const stepKey = (a: Type, b: Type, declarations: string, at: Step["at"]): string =>
  SUBTERM_STEPS.has(at.kind) ? `${String(a.id)}>${String(b.id)}` : `${declarations}@${at.kind} ${at.name}`;

// A type's identity across its instantiations: the declarations of its alias, else of its symbol. A type with neither
// (a union, an intersection, a primitive) is keyed by itself; its arms and members carry declarations of their own.
function* declarationOf(type: Type): APIRequestGenerator<string> {
  const symbol = (yield* type.getAliasSymbol.gen()) ?? (yield* type.getSymbol.gen());
  const keys = symbol === undefined ? [] : declarationKeys(symbol);
  return keys.length === 0 ? `type ${String(type.id)}` : keys.join(",");
}

const GLOBAL_SCOPE = "global";
// The platform's mutable list, whose `push` and index writes land in the list a slot of it holds.
const MUTABLE_ARRAY = "Array";

// The member name `o.member = value` assigns `value` into.
function assignedMember(value: Expression): Node | undefined {
  const { parent } = value;
  return isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    sameNode(parent.right, value) &&
    isPropertyAccessExpression(parent.left)
    ? parent.left.name
    : undefined;
}

const OPAQUE_FLAGS = [TypeFlags.Any, TypeFlags.Unknown, TypeFlags.NonPrimitive] as const;
// zod's methods whose argument is a value parse returns in place of the input: a default, a fallback on failure.
const ZOD_OUTPUT_VALUES: ReadonlySet<string> = new Set(["default", "prefault", "catch"]);

// What a validator's site takes from it, most telling first: the parsed value, only the verdict (a safe parse's
// `success` or `error`, or a parse's throw), or nothing at all.
const PARSE_USES = ["output", "verdict", "none"] as const;
type ParseUse = (typeof PARSE_USES)[number];

// The expression a call's answer reaches once the wrappers that pass it on unchanged are climbed.
function answerOf(call: Node): Node {
  let node = call;
  while (
    isParenthesizedExpression(node.parent) ||
    isAwaitExpression(node.parent) ||
    isNonNullExpression(node.parent) ||
    isAsExpression(node.parent) ||
    isSatisfiesExpression(node.parent)
  ) {
    node = node.parent;
  }
  return node;
}

const memberUse = (member: string): ParseUse => (member === ZOD_SAFE_DATA ? "output" : "verdict");

// How a validator's site uses its answer. A parse whose answer is discarded still throws its verdict; a safe parse
// yields its output only where `data` is read off the result, or where the result is handed on whole. A result bound
// to a name answers with the binding, whose uses decide.
function parseUse(call: Node, safe: boolean): ParseUse | Identifier {
  const outer = answerOf(call);
  const { parent } = outer;
  if (isExpressionStatement(parent) || isVoidExpression(parent)) {
    return safe ? "none" : "verdict";
  }
  if (!safe) {
    return "output";
  }
  if (isPropertyAccessExpression(parent) && sameNode(parent.expression, outer)) {
    return memberUse(parent.name.text);
  }
  if (!(isVariableDeclaration(parent) && sameNode(parent.initializer, outer))) {
    return "output";
  }
  if (isObjectBindingPattern(parent.name)) {
    return parent.name.elements.some((element) => keyText(element.propertyName ?? element.name) === ZOD_SAFE_DATA) ? "output" : "verdict";
  }
  return isIdentifier(parent.name) ? parent.name : "output";
}

// How the uses of the binding that holds a safe parse's result take it: any `data` read or whole hand-off is the
// output, a `success` or `error` read the verdict.
function resultUse(uses: readonly Identifier[]): ParseUse {
  const found = new Set<ParseUse>();
  for (const node of uses) {
    const { parent } = node;
    found.add(isPropertyAccessExpression(parent) && sameNode(parent.expression, node) ? memberUse(parent.name.text) : "output");
  }
  return PARSE_USES.find((use) => found.has(use)) ?? "none";
}

/** How each validator call's site uses its answer ({@link ParseUse}). A safe parse's result binding is used where an
 *  identifier's symbol is the binding's, so a nested scope that reuses the name uses another value. */
export function* parseUsesOf(state: GraphState, calls: readonly { readonly call: Node; readonly safe: boolean }[]): APIRequestGenerator<readonly ParseUse[]> {
  const { checker } = state.world;
  const keyOf = (symbol: NativeSymbol | undefined): string => (symbol === undefined ? "" : declarationKeys(symbol).join(","));
  const out: ParseUse[] = [];
  for (const use of calls.map(({ call, safe }) => parseUse(call, safe))) {
    if (typeof use === "string") {
      out.push(use);
      continue;
    }
    const candidates = sameTextIn(use);
    const symbols = yield* allOf(
      [use, ...candidates].map((node) =>
        isShorthandPropertyAssignment(node.parent) && sameNode(node.parent.name, node)
          ? checker.getShorthandAssignmentValueSymbol.gen(node.parent)
          : checker.getSymbolAtLocation.gen(node),
      ),
    );
    const [own = "", ...others] = symbols.map(keyOf);
    out.push(resultUse(candidates.filter((_, at) => own !== "" && others[at] === own)));
  }
  return out;
}

/** What a validator's site takes from its answer. */
export type { ParseUse };

// The member names one zod callback reads off the value it runs on: its parameter's member reads, or the keys it
// destructures.
function parameterReads(callback: Node, names: Set<string>): void {
  const [parameter] = isArrowFunction(callback) || isFunctionExpression(callback) ? callback.parameters : [];
  if (parameter === undefined) {
    return;
  }
  if (isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      const key = keyText(element.propertyName ?? element.name);
      if (key !== undefined) {
        names.add(key);
      }
    }
    return;
  }
  const held = isIdentifier(parameter.name) ? parameter.name.text : undefined;
  eachDescendant([callback], (inner) => {
    if (isPropertyAccessExpression(inner) && isIdentifier(inner.expression) && inner.expression.text === held) {
      names.add(inner.name.text);
    }
  });
}

// The member names a zod schema's own callbacks read off the value they run on, through its declarations' initializers,
// each at the key path of the schema the callback is chained on: `.superRefine((doc) => doc.stage …)` on the root reads
// `stage`, and the same on the schema under `inner` reads `inner.stage`. A callback inside another callback's body is
// not the schema's.
function callbackReadNames(declarations: readonly Node[]): readonly { readonly path: readonly string[]; readonly name: string }[] {
  const found: { readonly path: readonly string[]; readonly name: string }[] = [];
  for (const root of declarations) {
    eachDescendant([root], (node) => {
      const [callback] =
        isCallExpression(node) && isPropertyAccessExpression(node.expression) && ZOD_CALLBACKS.has(node.expression.name.text) ? node.arguments : [];
      const path = callback === undefined ? null : schemaPath(node, root);
      if (callback !== undefined && path !== null) {
        const names = new Set<string>();
        parameterReads(callback, names);
        found.push(...[...names].map((name) => ({ path, name })));
      }
    });
  }
  return found;
}

// The object keys from a schema declaration's root down to a schema inside it, or null where a function body lies
// between them.
function schemaPath(schema: Node, root: Node): readonly string[] | null {
  const path: string[] = [];
  for (let at = schema; !sameNode(at, root); at = at.parent) {
    if (isFunctionLike(at.parent)) {
      return null;
    }
    const key = isPropertyAssignment(at.parent) && sameNode(at.parent.initializer, at) ? keyText(at.parent.name) : undefined;
    if (key !== undefined) {
      path.unshift(key);
    }
  }
  return path;
}

// The type a value holds at a key path: each member's type, a list's elements in place of the list.
function* typeAtPath(state: GraphState, start: Type, path: readonly string[]): APIRequestGenerator<readonly Type[]> {
  const { checker } = state.world;
  let level: readonly Type[] = [start];
  for (const name of path) {
    const next: Type[] = [];
    for (const type of level) {
      const bare = yield* checker.getNonNullableType.gen(type);
      const held = (yield* checker.isArrayLikeType.gen(bare)) ? ((yield* checker.getIndexTypeOfType.gen(bare, IndexKind.Number)) ?? bare) : bare;
      for (const member of (yield* state.membersOf(held)).filter((candidate) => candidate.name === name)) {
        next.push(yield* checker.getTypeOfSymbol.gen(member));
      }
    }
    level = next;
  }
  return level;
}

const opaqueFlag = (type: Type): boolean => OPAQUE_FLAGS.some((flag) => hasFlag(type.flags, flag)) || type.isTypeParameter();

/** How far a deep walk goes past a type's members: `calls` adds each call's awaited return, as a published door's reader
 *  calls what it finds; `signatures` adds each call's and construction's parameters and returns, as the platform does
 *  with a stand-in for its own object. */
const DEEP_REACHES = ["members", "calls", "signatures"] as const;
type DeepReach = (typeof DEEP_REACHES)[number];
const deepKey = (type: Type, reach: DeepReach): string => `${String(type.id)}${reach}`;
const reachOf = (throughCalls: boolean): DeepReach => (throughCalls ? "calls" : "members");

/** A slot that names none of a value's members: whatever holds it reads them all. A function slot names its
 *  parameters and its return instead, which the flow walk pairs with the value's. */
export function* opaqueSlot(state: GraphState, type: Type): APIRequestGenerator<boolean> {
  if (opaqueFlag(type)) {
    return true;
  }
  const port = opaquePort(state);
  for (const arm of yield* constituents(type)) {
    if (opaqueFlag(arm) || (yield* opaqueArm(port, arm))) {
      return true;
    }
  }
  return false;
}

// What a native query generator yields; the API names it only inside its generator type.
type NativeYield = APIRequestGenerator extends Generator<infer Y, unknown, unknown> ? Y : never;

// The scanner's answers to the shared opaque ruling (`opaqueArm` in tooling/src/floor/shared-facts/cast-stand-ins.ts).
function opaquePort(state: GraphState): OpaquePort<Type, NativeYield, unknown> {
  const { checker } = state.world;
  return {
    flaggedOpaque: (type): boolean => OPAQUE_FLAGS.some((flag) => hasFlag(type.flags, flag)),
    primitive: isPrimitive,
    typeParameter: (type): boolean => type.isTypeParameter(),
    intersection: (type): boolean => type.isIntersectionType(),
    *shape(type): APIRequestGenerator<{ readonly members: number; readonly calls: number; readonly constructs: number }> {
      return {
        members: (yield* checker.getPropertiesOfType.gen(type)).length,
        calls: (yield* type.getCallSignatures.gen()).length,
        constructs: (yield* type.getConstructSignatures.gen()).length,
      };
    },
    *indexValues(type): APIRequestGenerator<readonly Type[]> {
      return (yield* checker.getIndexInfosOfType.gen(type)).map((info) => info.valueType);
    },
    *members(type): APIRequestGenerator<number> {
      return (yield* state.membersOf(type)).length;
    },
  };
}

/** The sends a message door pairs later (message-doors.ts): value nodes handed straight to a door, and the types of
 *  values a door's option literal carries. */
export interface HeldSends {
  readonly node: (node: Node) => boolean;
  readonly types: ReadonlySet<number>;
}

const NO_HELD_TYPES: ReadonlySet<number> = new Set();
const NO_CHECK_SITES: ReadonlySet<number> = new Set();
const NO_SITE_NODES: ReadonlyMap<number, Node> = new Map();

// A link outside a file's own walk: no held sends, no checked or narrowed sites, and the site nodes it is handed.
const outsideScope = (file: string, siteNodes: ReadonlyMap<number, Node> = NO_SITE_NODES): LinkScope => ({
  file,
  heldTypes: NO_HELD_TYPES,
  siteNodes,
  checkSites: NO_CHECK_SITES,
  narrowSites: NO_CHECK_SITES,
  walking: false,
});
const PROVIDER_SEND: Destination = { destination: "provider", receiver: null };
const WIRE: Destination["destination"] = "wire";
const UNFOLLOWED: Chase = { to: [], dropped: false, read: false, stopped: false, crossed: [] };

// The stand-in predicates' syntax tests over the native AST, which numbers `SyntaxKind` its own way.
const NATIVE_CAST_SYNTAX: CastSyntax<Node> = {
  thisKeyword: SyntaxKind.ThisKeyword,
  unknownKeyword: SyntaxKind.UnknownKeyword,
  isIdentifier,
  isSourceFile,
  isArrowFunction,
  isFunctionExpression,
  isReturnStatement,
  isFunctionLikeDeclaration,
  isFunctionTypeNode,
  isCallExpression,
  isPropertyAccessExpression,
  isWrapper: (node): node is ParenthesizedExpression | AsExpression | TypeAssertion =>
    isParenthesizedExpression(node) || isAsExpression(node) || isTypeAssertion(node),
};

// The platform's library declares this identifier, so a binding of ours under the same name is not it.
const platformOf =
  (names: LibraryNames) =>
  (identifier: Node): boolean =>
    names.declaredBy(identifier, PLATFORM);

// Whether a value is the platform's global object itself, `globalThis`, `window` or `self`.
const platformGlobal = (node: Node, names: LibraryNames): boolean => sharedPlatformGlobal(NATIVE_CAST_SYNTAX, node, platformOf(names));

// The platform's global object as a variable's initializer, the one flow-site position the library-name pre-pass
// collects it at.
const boundGlobal = (node: Node, names: LibraryNames): boolean =>
  isVariableDeclaration(node.parent) && sameNode(node.parent.initializer, node) && platformGlobal(node, names);

// Whether a type is the platform's global object, `typeof globalThis`, alone or as an arm of `Window & typeof globalThis`.
function* globalObjectType(type: Type): APIRequestGenerator<boolean> {
  for (const arm of type.isIntersectionType() ? yield* type.getTypes.gen() : [type]) {
    const symbol = yield* arm.getSymbol.gen();
    if (symbol !== undefined && isGlobalScope(symbol)) {
      return true;
    }
  }
  return false;
}

// The names of the types a type node refers to, at any depth: `Port` and `View` in `{ port: Port; view: () => View }`.
function typeNamesIn(node: Node): readonly Node[] {
  const out: Node[] = [];
  const visit = (at: Node): boolean => {
    if (isTypeReferenceNode(at)) {
      out.push(at.typeName);
    }
    return true;
  };
  walkNodes([node], visit);
  return out;
}

// The dev bridge: a global our own `declare global` declares, which snap's `--eval` drives read outside the program, so
// every member a value published on it holds is read and sent nowhere (D360).
const DEV_BRIDGE_READ: Outcome = { read: true, sends: [], crossed: [] };
// A contract member typed as a method whose return names none of the value's members.
const WIDE_METHOD = "wide method";

// What a chase decides for an escaping value: `read` where some path reads it whole, and every place it is sent, none
// where nothing receives it.
// `crossed`: the message door sends it reached, settled once the doors are paired.
interface Outcome {
  readonly read: boolean;
  readonly sends: readonly Destination[];
  readonly crossed: readonly Crossing[];
}

const UNCLASSIFIED_OUTCOME: Outcome = { read: false, sends: [UNCLASSIFIED], crossed: [] };

// Members a chase carried into a message door's send, with the site they escape at once the crossing is settled.
interface CrossedMembers {
  readonly members: readonly DeclKey[];
  readonly site: { readonly file: string; readonly at: number };
  readonly crossed: readonly Crossing[];
}

// Each destination once: two paths can reach one receiver.
const distinctSends = (to: readonly Destination[]): readonly Destination[] => [
  ...new Map(to.map((send) => [`${send.destination} ${send.receiver ?? ""}`, send] as const)).values(),
];

// The ids of a slot's arms that carry a string index signature.
function* stringIndexedArms(checker: Checker, slot: Type): APIRequestGenerator<readonly number[]> {
  const out: number[] = [];
  for (const arm of yield* constituents(slot)) {
    if (!isPrimitive(arm) && (yield* checker.getIndexInfoOfType.gen(arm, IndexKind.String)) !== undefined) {
      out.push(arm.id);
    }
  }
  return out;
}

// The value types of a slot's string index signatures that hold members: an entry filling one is a value of that type.
function* indexValueTypes(state: GraphState, slot: Type): APIRequestGenerator<readonly Type[]> {
  const out: Type[] = [];
  for (const arm of yield* constituents(slot)) {
    const info = isPrimitive(arm) ? undefined : yield* state.world.checker.getIndexInfoOfType.gen(arm, IndexKind.String);
    if (info !== undefined && !isPrimitive(info.valueType) && (yield* state.membersOf(info.valueType)).length > 0) {
      out.push(info.valueType);
    }
  }
  return out;
}

// The value type of each string index signature a type's object arms declare.
function* ownIndexValues(checker: Checker, type: Type): APIRequestGenerator<readonly Type[]> {
  const out: Type[] = [];
  for (const arm of yield* constituents(type)) {
    const info = isPrimitive(arm) ? undefined : yield* checker.getIndexInfoOfType.gen(arm, IndexKind.String);
    if (info !== undefined) {
      out.push(info.valueType);
    }
  }
  return out;
}

const NO_NAMES: ReadonlySet<string> = new Set();

// The keys an object literal sets after the spread whose value `node` is: each overrides the spread's member of its
// name, so the spread hands that member to nothing (`{ ...row, body: "b" }` hands on no `row.body`).
function shadowedBySpread(node: Node | undefined): ReadonlySet<string> {
  const spread = node?.parent;
  if (spread === undefined || !isSpreadAssignment(spread) || !isObjectLiteralExpression(spread.parent)) {
    return NO_NAMES;
  }
  const later = spread.parent.properties.filter((property) => property.pos > spread.pos);
  return new Set(later.flatMap((property) => (isSpreadAssignment(property) ? [] : (keyText(property.name) ?? []))));
}

// The value node behind each site position a file's pairs carry: a hand-off, a flow site, a type pair, a checked value.
function siteNodesOf(sites: FileSites): ReadonlyMap<number, Node> {
  const out = new Map<number, Node>();
  const add = (at: number, node: Node): void => {
    out.getOrInsert(at, node);
  };
  for (const { node } of sites.handedWhole) {
    const value = isSpreadElement(node) ? node.expression : node;
    add(value.pos, value);
  }
  for (const { value } of sites.flowSites) {
    for (const branch of branchesOf(value)) {
      add(branch.pos, branch);
    }
  }
  for (const { value } of [...sites.typePairs, ...sites.narrowings]) {
    add(value.pos, value);
  }
  for (const { value, type } of sites.checkedValues) {
    add(type.pos, value);
  }
  return out;
}
const CHECKED_MARK = "!checked";
const NARROWED_MARK = "!narrowed";

// A checked or a narrowed pair carries other roles than a plain flow of the same types, so it walks apart.
function siteMark(site: number, scope: LinkScope): string {
  if (scope.checkSites.has(site)) {
    return CHECKED_MARK;
  }
  return scope.narrowSites.has(site) ? NARROWED_MARK : "";
}
// One file's claims in a per-file claim map, made on its first claim.
const claimsOf = (claims: Map<string, Set<number>>, file: string): Set<number> => claims.getOrInsertComputed(file, () => new Set());
const NO_TALLY = { add: (): void => undefined, counts: new Map<string, number>() } as const;

export class Flows {
  readonly #state: GraphState;
  readonly #variances: Variances;
  readonly #opaque = new Map<number, boolean>();
  readonly #deep = new Map<string, readonly DeclKey[]>();
  // The pairs walked, each once per file that hands it on: every file records its own roles and sites for a pair, so
  // what a file's link records never depends on which file the walk met first. A repeat walk asks only what the answer
  // memo already holds. Each file keeps its claims as ids of keys held once for every file (#claimIds): a member pair's
  // key spells its declarations' paths, and a copy of it per file was most of the link's heap.
  readonly #claimIds = new Map<string, number>();
  readonly #done = new Map<string, Set<number>>();
  // The member pairs a walk went below, by their declarations: another instantiation of one pair adds no new member.
  readonly #doneMembers = new Map<string, Set<number>>();
  // The check facts the link recorded, by their first member.
  readonly #checked = new Map<DeclKey, Set<DeclKey>>();
  readonly #walkTrace: { record: number } | null;
  #reach: ProviderReach | undefined;
  // The value types handed into each string-indexed slot type, by `file|type id`: a literal key read through that type in
  // the same file reads the values' members of the key's name (keys.ts).
  readonly #sinks = new Map<string, Type[]>();
  // The member paths each parameter is assigned through (`round.settle.reason = r`), by the parameter's declaration, and
  // each argument our calls hand a parameter: settle flows the argument's member at an assigned path back from the
  // assigned member.
  readonly #assignedPaths = new Map<string, AssignedPath[]>();
  readonly #arguments: { readonly parameter: string; readonly value: Type }[] = [];
  // The element pairs back from each mutable list slot, with the declarations of the binding that holds the list, and
  // the bindings something writes into (`into.push(row)`): settle links each pair back whose binding is written.
  readonly #pushedInto: (Filled & { readonly holder: readonly DeclKey[] })[] = [];
  readonly #writtenLists = new Set<DeclKey>();
  // The hand-offs whose slot names a member of ours the value's type dropped, traced in settle once every call site is
  // known (values.ts); only a file's own walk records them, while its site nodes are known.
  readonly #values: ValueTracer;
  readonly #traceRequests: TraceRequest[] = [];
  readonly #traced = new Set<string>();
  // The door crossings the chases reached, settled after every other link (MessageDoors.crossedTo).
  readonly #crossings: CrossedMembers[] = [];
  readonly #doors: DoorCrossings;
  readonly #scope: ChaseScope;
  // What the link has done so far, for the heartbeat: a link that does not end names the level and walk it is stuck in.
  readonly #gauges: Record<LinkGauge, number> = {
    levels: 0,
    deepest: 0,
    open: 0,
    widest: 0,
    fresh: 0,
    freshMost: 0,
    repeat: 0,
    repeatMost: 0,
    operandWalks: 0,
    operandSteps: 0,
    operandWidest: 0,
    reentries: 0,
    memberMatches: 0,
  };
  // The file-free halves of the link, each made once per key (sharedOf): every file that reaches a pair reads its walk and
  // its member matches here and records their effects at its own site.
  readonly #operandWalks = new Map<string, Flight<OperandWalk>>();
  readonly #memberMatches = new Map<string, Flight<MemberMatch>>();
  readonly #inheritedMembers = new Map<string, Flight<InheritedMembers>>();

  constructor(state: GraphState, doors: DoorCrossings) {
    this.#state = state;
    this.#doors = doors;
    this.#scope = {
      doors,
      count: (name, by): void => {
        state.count(name, by);
      },
    };
    this.#variances = new Variances(state);
    this.#values = new ValueTracer(state);
    this.#walkTrace = tracing(state.session.options, "flow-walk") === undefined ? null : { record: 0 };
    for (const key of LINK_GAUGE_KEYS) {
      state.world.gauges.set(LINK_GAUGES[key], () => this.#gauges[key]);
    }
  }

  /** Every file's hand-offs and flow sites, linked to a fixpoint of member pairs; a value a file's `held` answers true
   *  for is a message door's send, paired later (message-doors.ts). Each file's pairs are gathered first; then every
   *  file links at once, level by level in one batch, so the walk's rounds follow its deepest link, not its files. */
  files(walked: readonly { readonly sites: FileSites; readonly held: HeldSends; readonly flowSites: FlowSiteAsks }[]): void {
    const { state } = this;
    // the request reach is read inside the batch, where no batch of its own may run
    this.#providerReach();
    state.spans.pass("flows.link", () => state.batch(walked.map(({ sites, held, flowSites }) => this.#fileOf(sites, held, flowSites))));
    state.spans.pass("flows.assertions", () => state.batch(walked.map(({ sites }) => this.#assertionsOf(sites))));
    state.spans.pass("flows.predicateStandIns", () => state.batch(walked.map(({ sites }) => this.#predicateStandInsOf(sites))));
  }

  // One file's hand-offs gathered into pairs, linked in the file's own scope.
  *#fileOf(sites: FileSites, held: HeldSends, flowSites: FlowSiteAsks): APIRequestGenerator<void> {
    yield* this.#assignedThroughOf(sites);
    yield* this.#parameterArgumentsOf(sites);
    yield* this.#listWritesOf(sites);
    const handed = yield* this.#handedWholeOf(sites, held.node);
    // a literal a library takes by identity holds values nothing reads, so its elements fill no slot either
    const taken = (node: Node): boolean => held.node(node) || handed.taken.some((whole) => node.pos >= whole.pos && node.end <= whole.end);
    const checked = yield* this.#checkedPairsOf(sites);
    const narrowed = yield* this.#typePairsOf(sites.narrowings);
    const typed = yield* this.#typePairsOf(sites.typePairs);
    const flowed = yield* this.#flowPairsOf(flowSites, taken);
    yield* this.linkOf([...handed.pairs, ...flowed, ...typed, ...checked, ...narrowed], {
      file: sites.file,
      heldTypes: held.types,
      siteNodes: siteNodesOf(sites),
      checkSites: new Set(checked.map(({ site }) => site)),
      narrowSites: new Set(narrowed.map(({ site }) => site)),
      walking: true,
    });
  }

  // An assertion hands its operand to the asserted type. Of a parameter a library typed (or a returned closure's
  // `unknown` parameter), the asserted type's members go to that library (or the closure's unseen caller), which hands
  // the object in and reads it back (open-sends.ts assertedDestination). Into an opaque type the operand is handed on
  // and escapes only where the chase names a receiver or a provider request: an unfollowed cast is no send. Of the
  // platform's own value, or `this` an outside caller binds (`outsideThis`), the asserted type stands in for the
  // platform's or the library's declaration: the platform or the library supplies the object,
  // so it writes each member the product reads and reads each member the product writes or passes in, through calls and
  // constructions (state.ts `hostSupplied`). Only a member declared in the asserting file, or in the file of a type the
  // assertion names, is the stand-in's: a product type a stand-in's signature names from elsewhere is a value the product
  // hands the platform, judged by its own roles.
  *#assertionsOf(sites: FileSites): APIRequestGenerator<void> {
    const { state } = this;
    const { assertions } = sites;
    if (assertions.length === 0) {
      return;
    }
    const asserted = yield* typesAtOf(state.world, assertions);
    const names = libraryNames(state.world);
    const platform = assertions.flatMap((assertion, at) => {
      const type = asserted[at];
      const supplied = isStandIn(NATIVE_CAST_SYNTAX, assertion.expression, platformOf(names));
      return type !== undefined && supplied ? [{ type, node: assertion.type, file: sites.file }] : [];
    });
    yield* this.#standInsOf(platform);
    const operands = yield* typesAtOf(
      state.world,
      assertions.map(({ expression }) => expression),
    );
    const libraries = yield* allOf(assertions.map((assertion) => assertedDestination(state.world, assertion)));
    yield* this.#opaqueTypesOf(asserted);
    const handedOn = assertions.flatMap((assertion, at) => {
      const [type, operand] = [asserted[at], operands[at]];
      return libraries[at] === null &&
        type !== undefined &&
        operand !== undefined &&
        this.#opaque.get(type.id) === true &&
        !isPrimitive(operand) &&
        !opaqueFlag(operand)
        ? [{ assertion, operand }]
        : [];
    });
    const chases = yield* allOf(handedOn.map(({ assertion }) => sendChase(state.world, assertion, this.#scope)));
    this.#countStops(chases);
    // every assertion settles together: in turn, a file's rounds would grow with its assertions
    const settles: APIRequestGenerator<void>[] = [];
    for (const [at, assertion] of assertions.entries()) {
      const [library, type] = [libraries[at], asserted[at]];
      if (library !== null && library !== undefined && type !== undefined) {
        settles.push(this.escapeOf(type, false, { file: sites.file, at: assertion.pos }, library));
      }
    }
    for (const [y, { assertion, operand }] of handedOn.entries()) {
      const site = { file: sites.file, at: assertion.pos };
      settles.push(...this.#assertionSends(assertion, chases[y]).map((send) => this.escapeOf(operand, false, site, send)));
      const crossed = chases[y]?.crossed ?? [];
      if (crossed.length > 0) {
        settles.push(this.#crossedOf(operand, site, crossed));
      }
    }
    yield* allOf(settles);
  }

  // Each stand-in type's members, at any depth through signatures, as the platform's or a library's: only a member
  // declared in the file that made the type a stand-in, or in the file of a type its type node names.
  *#standInsOf(found: readonly { readonly type: Type; readonly node: Node; readonly file: string }[]): APIRequestGenerator<void> {
    const { state } = this;
    const named = found.map(({ node }) => typeNamesIn(node));
    const symbols = yield* allOf(named.flat().map((name) => state.world.checker.getSymbolAtLocation.gen(name)));
    const files = (yield* state.declarationsOf(symbols)).map((keys) => keys.map((key) => declKeyParts(key).file));
    let next = 0;
    const standIns = found.map(({ file }, y) => {
      const count = named[y]?.length ?? 0;
      const standIn = new Set([file, ...files.slice(next, next + count).flat()]);
      next += count;
      return standIn;
    });
    const members = yield* allOf(found.map(({ type }) => this.#deepMembersOf(type, "signatures")));
    for (const [y, standIn] of standIns.entries()) {
      state.hostSupply((members[y] ?? []).filter((key) => standIn.has(declKeyParts(key).file)));
    }
  }

  // A type predicate's narrowed type over a value read off a library's or the platform's declaration (stand-ins.ts
  // `libraryNarrowingsOf`) stands in for that object, as an asserted platform value's type does.
  *#predicateStandInsOf(sites: FileSites): APIRequestGenerator<void> {
    const narrowings = yield* libraryNarrowingsOf(this.#state, sites.inferredCalls);
    if (narrowings.length === 0) {
      return;
    }
    const types = yield* typesAtOf(
      this.#state.world,
      narrowings.map(({ narrowed }) => narrowed),
    );
    yield* this.#standInsOf(
      narrowings.flatMap(({ narrowed, file }, at) => {
        const type = types[at];
        return type === undefined ? [] : [{ type, node: narrowed, file }];
      }),
    );
  }

  // Where a cast's operand goes: every place its chase names, else a provider request it reaches, else nowhere. A path
  // the depth bound stopped is unclassified.
  #assertionSends(assertion: Node, chase: Chase | undefined): readonly Destination[] {
    const chased = distinctSends([...(chase?.to ?? []), ...(chase?.stopped === true ? [UNCLASSIFIED] : [])]);
    if (chased.length > 0) {
      return chased;
    }
    return this.#providerReach().has(assertion) ? [PROVIDER_SEND] : [];
  }

  // `defs satisfies Record<Task, TaskFields>`: the checked type is the value's slot, made at the type node.
  *#checkedPairsOf(sites: FileSites): APIRequestGenerator<readonly FlowPair[]> {
    const { world } = this.state;
    const values = yield* typesAtOf(
      world,
      sites.checkedValues.map(({ value }) => value),
    );
    const slots = yield* typesAtOf(
      world,
      sites.checkedValues.map(({ type }) => type),
    );
    return sites.checkedValues.flatMap((pair, at) => {
      const value = values[at];
      const slot = slots[at];
      return value === undefined || slot === undefined ? [] : [{ slot, value, site: pair.type.pos }];
    });
  }

  // A pair's identity on the walk: a checked pair is apart from an unchecked one of the same types, since it also
  // carries reads, and a spread's pair is apart by the keys set over it, since it hands those members to nothing.
  #pairKey({ slot, value, site, whole }: FlowPair, scope: LinkScope): string {
    const shadowed = whole === true ? [...shadowedBySpread(scope.siteNodes.get(site))].sort() : [];
    return `${String(slot.id)}>${String(value.id)}${siteMark(site, scope)}${shadowed.length > 0 ? `-${shadowed.join(",")}` : ""}`;
  }

  *#typePairsOf(pairs: FileSites["typePairs"]): APIRequestGenerator<readonly FlowPair[]> {
    const { world } = this.state;
    const values = yield* typesAtOf(
      world,
      pairs.map(({ value }) => value),
    );
    const slots = yield* typesAtOf(
      world,
      pairs.map(({ slot }) => slot),
    );
    return pairs.flatMap((pair, at) => {
      const value = values[at];
      const slot = slots[at];
      return value === undefined || slot === undefined ? [] : [{ slot, value, site: pair.value.pos }];
    });
  }

  /** Build what {@link Flows.linkOf} reads and must not batch for inside a batch. Call before a batch that links. */
  readyLinks(): void {
    this.#providerReach();
  }

  /** Link slot and value pairs to their fixpoint, the roles they give landing in `file`; inside a request generator,
   *  after {@link Flows.readyLinks}. */
  *linkFileOf(pairs: readonly FlowPair[], file: string): APIRequestGenerator<void> {
    yield* this.linkOf(pairs, outsideScope(file));
  }

  /** {@link Flows.linkFileOf} in a file's own scope. */
  *linkOf(pairs: readonly FlowPair[], scope: LinkScope): APIRequestGenerator<void> {
    const gauges = this.#gauges;
    const claims = { fresh: 0, repeat: 0 };
    let depth = 0;
    for (let level: readonly FlowPair[] = pairs.map((pair) => ({ ...pair, whole: true })); level.length > 0; ) {
      gauges.open += level.length;
      gauges.widest = Math.max(gauges.widest, level.length);
      const open = level.length;
      try {
        level = yield* this.#linkLevelOf(level, scope, claims);
      } finally {
        gauges.open -= open;
      }
      depth += 1;
      gauges.levels += 1;
      gauges.deepest = Math.max(gauges.deepest, depth);
      gauges.freshMost = Math.max(gauges.freshMost, claims.fresh);
      gauges.repeatMost = Math.max(gauges.repeatMost, claims.repeat);
    }
  }

  *#opaqueTypesOf(types: readonly Type[]): APIRequestGenerator<void> {
    const fresh = [...new Map(types.filter((type) => !this.#opaque.has(type.id)).map((type) => [type.id, type])).values()];
    const answers = yield* allOf(fresh.map((type) => opaqueSlot(this.#state, type)));
    for (const [at, type] of fresh.entries()) {
      this.#opaque.set(type.id, answers[at] === true);
    }
  }

  /**
   * Every member a value holds, all the way down: a serializer or a log sink walks the whole tree, a list's elements
   * and an index signature's values included. The walk goes into a member's type only when the member is declared in
   * the tree, so a library or platform type is read at its surface. `throughCalls` also walks each function member's
   * awaited return, as a published door's reader calls what it finds.
   */
  *deepMembersOf(start: Type, throughCalls: boolean): APIRequestGenerator<readonly DeclKey[]> {
    return yield* this.#deepMembersOf(start, reachOf(throughCalls));
  }

  // A type's answer is kept only once its own walk has finished, so every kept answer is a whole closure and a walk that
  // reuses it reaches what it would have reached alone, whichever walk asked first.
  *#deepMembersOf(start: Type, reach: DeepReach): APIRequestGenerator<readonly DeclKey[]> {
    const key = deepKey(start, reach);
    const known = this.#deep.get(key);
    if (known !== undefined) {
      return known;
    }
    const { checker } = this.#state.world;
    const found = new Set<DeclKey>();
    const seen = new Set<number>([start.id]);
    // each type carries the generic instantiations above it on its path (instanceShape): a recursive generic holds a
    // larger instance of itself at every level (`Node<T> { next: Node<Box<T>> }`), so no type id repeats, and the path
    // stops where an instance is made of the same declarations as one above it, as the flow walk's alias stop does
    let level: readonly { readonly type: Type; readonly above: ReadonlySet<string> }[] = [{ type: start, above: NO_ALIASES }];
    while (level.length > 0) {
      const shapes = yield* allOf(level.map(({ type }) => instanceShape(checker, type)));
      const reached = yield* allOf(level.map(({ type }) => this.#deepLevelOf([type], reach, found)));
      const candidates = level.flatMap(({ above }, at) => {
        const below = withShape(above, shapes[at]);
        return (reached[at] ?? []).filter((type) => !(isPrimitive(type) || seen.has(type.id))).map((type) => ({ type, above: below }));
      });
      const own = yield* allOf(candidates.map(({ type }) => instanceShape(checker, type)));
      const next: { readonly type: Type; readonly above: ReadonlySet<string> }[] = [];
      for (const [at, candidate] of candidates.entries()) {
        if (seen.has(candidate.type.id) || reenters(candidate.above, own[at])) {
          continue;
        }
        seen.add(candidate.type.id);
        const cached = this.#deep.get(deepKey(candidate.type, reach));
        if (cached === undefined) {
          next.push(candidate);
        }
        for (const decl of cached ?? []) {
          found.add(decl);
        }
      }
      level = next;
    }
    const out = [...found];
    this.#deep.set(key, out);
    return out;
  }

  get state(): GraphState {
    return this.#state;
  }

  // One level of a deep walk: the members of ours it adds to `found`, and the types they and the level hold. A Drizzle
  // row's members declare nothing and stand for its table's columns, so a row sent whole sends each column. The
  // platform's global object is never walked into (the module header holds the ruling).
  *#deepLevelOf(walked: readonly Type[], reach: DeepReach, found: Set<DeclKey>): APIRequestGenerator<readonly Type[]> {
    const { state } = this;
    const platform = yield* allOf(walked.map((type) => globalObjectType(type)));
    const level = walked.filter((_, at) => platform[at] !== true);
    const held = (yield* allOf(level.map((type) => state.membersOf(type)))).flatMap((members, at) => {
      const holder = level[at];
      return holder === undefined ? [] : members.map((value) => ({ holder, value }));
    });
    const symbols = held.map(({ value }) => value);
    const decls = yield* this.#withRowColumnsOf(held, yield* state.declarationsOf(symbols));
    for (const decl of decls.flat()) {
      found.add(decl);
    }
    const ours = symbols.filter((_, at) => (decls[at]?.length ?? 0) > 0);
    return [
      ...(yield* allOf(ours.map((symbol) => state.world.typeOfSymbolOf(symbol)))),
      ...(yield* allOf(level.map((type) => this.#contained(type, reach)))).flat(),
    ];
  }

  // The types a value holds besides its members: a list's or tuple's element types, an index signature's value type,
  // and a mapped type's template (`Record<Key, { root: string }>`), whose members a library's own key type declares.
  *#contained(type: Type, reach: DeepReach): APIRequestGenerator<readonly Type[]> {
    const { checker } = this.#state.world;
    const out: Type[] = [];
    for (const arm of (yield* constituents(type)).filter((candidate) => !isPrimitive(candidate))) {
      if (arm.isTypeReference() && (yield* checker.isArrayLikeType.gen(arm))) {
        out.push(...(yield* checker.getTypeArguments.gen(arm)));
      }
      out.push(...(yield* checker.getIndexInfosOfType.gen(arm)).map((info) => info.valueType));
      if (arm.isMappedType()) {
        out.push(yield* arm.getTemplateType.gen());
      }
      if (reach === "calls") {
        out.push(...(yield* this.#awaitedReturns(yield* arm.getCallSignatures.gen())));
      }
      if (reach === "signatures") {
        out.push(...(yield* this.#signatureTypes(arm)));
      }
    }
    return out;
  }

  // Each call's and construction's awaited return and parameter types.
  *#signatureTypes(type: Type): APIRequestGenerator<readonly Type[]> {
    const { checker } = this.#state.world;
    const signatures = [...(yield* type.getCallSignatures.gen()), ...(yield* type.getConstructSignatures.gen())];
    const out = [...(yield* this.#awaitedReturns(signatures))];
    for (const signature of signatures) {
      for (const parameter of yield* signature.getParameters.gen()) {
        out.push(yield* checker.getTypeOfSymbol.gen(parameter));
      }
    }
    return out;
  }

  *#awaitedReturns(signatures: readonly Signature[]): APIRequestGenerator<readonly Type[]> {
    const out: Type[] = [];
    for (const signature of signatures) {
      const returned = yield* signature.getReturnType.gen();
      out.push((yield* this.#state.world.checker.getAwaitedType.gen(returned)) ?? returned);
    }
    return out;
  }

  /** Record every member a value holds as escaping at `site`, each sent where `send` names; a value published through
   *  our own global door escapes through its calls' returns too, as the door's reader calls what it finds. */
  escape(value: Type, door: boolean, site: { readonly file: string; readonly at: number }, send: Destination): void {
    this.#state.batch([this.escapeOf(value, door, site, send)]);
  }

  /** {@link Flows.escape} inside a request generator. */
  *escapeOf(value: Type, door: boolean, site: { readonly file: string; readonly at: number }, send: Destination): APIRequestGenerator<void> {
    if (this.#state.session.options.ablate.has("escape")) {
      return;
    }
    this.#state.escapeAll(yield* this.deepMembersOf(value, door), site, send);
    this.#state.count("values escaped whole");
  }

  // A value handed on whole: into an opaque slot it escapes; into a slot naming its members it pairs member by member.
  *#handedWholeOf(
    sites: FileSites,
    held: (node: Node) => boolean,
  ): APIRequestGenerator<{ readonly pairs: readonly FlowPair[]; readonly taken: readonly Node[] }> {
    const { state } = this;
    const zod = yield* this.#zodCallsDroppedOf(sites.handedWhole.filter(({ node }) => !held(node)));
    const validated = yield* this.#validatedPairsOf(zod.validated, sites.file);
    const handed = [...zod.kept, ...(yield* this.#publishedOf(sites))];
    if (handed.length === 0) {
      return { pairs: validated, taken: [] };
    }
    const calls = yield* this.#libraryCallsOf(handed);
    const nodes = handed.map(({ node }) => (isSpreadElement(node) ? node.expression : node));
    const values = yield* typesAtOf(state.world, nodes);
    const slotAt = handed.flatMap((entry, at) => (entry.spread ? [] : [at]));
    const contextual = yield* allOf(slotAt.flatMap((at) => (nodes[at] === undefined ? [] : [state.world.checker.getContextualType.gen(nodes[at])])));
    const slots = new Map(slotAt.map((at, y) => [at, contextual[y]]));
    yield* this.#opaqueTypesOf([...slots.values()].flatMap((type) => (type === undefined ? [] : [type])));
    // a library slot typed `unknown` takes the value by identity (open-sends.ts identitySlot): the value is neither read nor sent
    const identityAsks = [...slots.entries()].flatMap(([at, slot]) => (slot !== undefined && calls.library.has(at) ? [{ at, slot }] : []));
    const identity = yield* allOf(identityAsks.map(({ slot }) => identitySlot(state.world, slot)));
    const weak = yield* this.#weakKeysOf(handed, slots, nodes, sites.file);
    const taken = new Set([...identityAsks.flatMap(({ at }, y) => (identity[y] === true ? [at] : [])), ...weak]);
    const spreads = yield* this.#spreadPairsOf(handed, values);
    const holders = yield* this.#parameterHoldersOf(handed);
    const armed = yield* this.#objectArmsOfOpaqueOf(handed.map((_, at) => ({ slot: slots.get(at), value: values[at] })));
    const pairs: FlowPair[] = [];
    const escaping: { readonly at: number; readonly value: Type; readonly door: boolean }[] = [];
    const names = libraryNames(state.world);
    for (const [at, entry] of handed.entries()) {
      const value = values[at];
      const slot = slots.get(at);
      if (spreads.paired.has(at) || taken.has(at) || value === undefined || isPrimitive(value)) {
        continue;
      }
      // The platform's global object handed on whole, as `Reflect.get(globalThis, k)` or `listen.call(globalThis, …)`
      // do, moves nothing the platform does not hold already: a global published on it is read by name, never by this.
      const node = nodes[at];
      if (!entry.door && node !== undefined && platformGlobal(node, names)) {
        continue;
      }
      const into = entry.spread || entry.door || calls.generic.has(at) ? null : this.#slotsTaking(slot, armed[at] ?? []);
      if (into === null) {
        escaping.push({ at, value, door: entry.door });
      } else {
        pairs.push(...into.map((taking) => ({ slot: taking, value, site: nodes[at]?.pos ?? entry.node.pos, holder: holders[at] ?? [] })));
      }
    }
    yield* this.#escapeHandedOf(
      escaping.map(({ at, value, door }) => ({ node: nodes[at], value, door, contract: door ? slots.get(at) : undefined })),
      sites.file,
    );
    yield* this.#recordSinksOf(
      sites.file,
      escaping.flatMap(({ at, value }) => {
        const slot = slots.get(at);
        return slot === undefined ? [] : [{ slot, value }];
      }),
    );
    return { pairs: [...validated, ...spreads.pairs, ...pairs], taken: [...taken].flatMap((at) => (nodes[at] === undefined ? [] : [nodes[at]])) };
  }

  // A WeakMap or WeakSet holds its key by identity and never hands it back, so a key fills nothing of the key type: each
  // member of that type the key value does not itself declare takes a key use where the key is handed, as tsc holds the
  // key to it. The value's own members keep their own roles. A Map's keys come back through iteration, so a Map key
  // still pairs.
  *#weakKeysOf(
    handed: readonly HandedWhole[],
    slots: ReadonlyMap<number, Type | undefined>,
    nodes: readonly Node[],
    file: string,
  ): APIRequestGenerator<readonly number[]> {
    const state = this.#state;
    const asks = handed.flatMap(({ call, spread }, x) => {
      const callee = call?.node.expression;
      return call?.index === 0 && !spread && callee !== undefined && isPropertyAccessExpression(callee) ? [{ x, name: callee.name }] : [];
    });
    const symbols = yield* symbolsAtOf(
      state.world,
      asks.map(({ name }) => name),
    );
    const members = yield* allOf(symbols.map((symbol) => platformMember(state.world, symbol)));
    const weak = asks.filter((_, y) => WEAK_COLLECTIONS.has(members[y]?.container ?? "")).map(({ x }) => x);
    const held = weak.flatMap((x) => {
      const node = nodes[x];
      return node === undefined ? [] : [{ x, node }];
    });
    const keys = yield* typesAtOf(
      state.world,
      held.map(({ node }) => node),
    );
    const keyed = held.flatMap(({ x, node }, y) => {
      const slot = slots.get(x);
      const key = keys[y];
      return slot === undefined || key === undefined ? [] : [{ node, slot, key }];
    });
    // only a restated key type is held to the key by tsc alone; the key's own members keep their own roles
    const owns = yield* allOf(keyed.map(({ key }) => this.deepMembersOf(key, false)));
    const slotMembers = yield* allOf(keyed.map(({ slot }) => this.deepMembersOf(slot, false)));
    for (const [y, { node }] of keyed.entries()) {
      const own = new Set(owns[y]);
      state.roleAll(
        (slotMembers[y] ?? []).filter((member) => !own.has(member)),
        "key",
        file,
        node.pos,
      );
    }
    return weak;
  }

  // The slots a value handed on whole fills: the object arms an opaque union of a type parameter takes it into, else the
  // slot itself; null where an opaque slot takes it whole, so it escapes.
  #slotsTaking(slot: Type | undefined, arms: readonly Type[]): readonly Type[] | null {
    if (arms.length > 0) {
      return arms;
    }
    if (slot === undefined) {
      return [];
    }
    return this.#opaque.get(slot.id) === true ? null : [slot];
  }

  // For an opaque union slot of a type parameter and object arms, and a value no type parameter types, the object arms it
  // fills; empty for any other slot or value.
  *#objectArmsOfOpaqueOf(
    asks: readonly { readonly slot: Type | undefined; readonly value: Type | undefined }[],
  ): APIRequestGenerator<readonly (readonly Type[])[]> {
    const answers = yield* allOf(
      asks.map(({ slot, value }) =>
        slot === undefined || value === undefined || !slot.isUnionType() || this.#opaque.get(slot.id) !== true || opaqueFlag(value)
          ? answer<readonly Type[]>([])
          : constituents(slot),
      ),
    );
    return answers.map((arms) => {
      const objects = arms.filter((arm) => !(opaqueFlag(arm) || isPrimitive(arm)));
      const parameters = arms.filter((arm) => arm.isTypeParameter());
      // only a union whose opaque arms are type parameters: an `unknown` or `any` arm takes the value whole
      return parameters.length > 0 && arms.every((arm) => isPrimitive(arm) || arm.isTypeParameter() || !opaqueFlag(arm)) ? objects : [];
    });
  }

  // The declarations of the parameter each handed argument lands in, empty for a spread or a value no call takes.
  *#parameterHoldersOf(handed: readonly HandedWhole[]): APIRequestGenerator<readonly (readonly DeclKey[])[]> {
    const { state } = this;
    const parameters = yield* allOf(
      handed.map(({ call, spread }) =>
        call === undefined || spread ? answer<NativeSymbol | undefined>(undefined) : parameterOf(state, call.node, call.index),
      ),
    );
    return yield* state.declarationsOf(parameters);
  }

  // Values handed whole into opaque slots: each goes where its chase leads, with the type a `satisfies` holds it to.
  // A value published on the dev bridge is read whole, and so is its declared contract, `contract`, the global's own
  // type: outside agents pick from either by name, whatever the chase from the assignment finds.
  *#escapeHandedOf(
    escaping: readonly { readonly node: Node | undefined; readonly value: Type; readonly door: boolean; readonly contract?: Type | undefined }[],
    file: string,
  ): APIRequestGenerator<void> {
    const outcomes = yield* this.#destinationsOf(escaping.map(({ node }) => node));
    const checked = yield* this.#checkedTypesOf(escaping.map(({ node }) => node));
    yield* allOf(
      escaping.flatMap(({ node, value, door, contract }, y) => {
        const site = { file, at: node?.pos ?? 0 };
        const outcome = door ? DEV_BRIDGE_READ : outcomes[y];
        return [
          ...[value, ...(checked[y] === undefined ? [] : [checked[y]])].map((type) => this.#settleOf(type, door, site, outcome)),
          ...(contract === undefined ? [] : [this.#settleOf(contract, door, site, DEV_BRIDGE_READ), this.#bridgeUsesOf(node, contract, site)]),
        ];
      }),
    );
  }

  // The rest of what the dev bridge publishes counts as used too (D360). Each argument a published method takes is the
  // agent's to fill, so its members are written. Where the contract types a method's return wide, such as
  // `snap(): Record<string, unknown>`, the value the published body returns is what the agent reads, so its members are
  // read.
  *#bridgeUsesOf(node: Node | undefined, contract: Type, site: { readonly file: string; readonly at: number }): APIRequestGenerator<void> {
    const state = this.#state;
    const parameters = yield* this.#bridgeParameters(contract);
    state.roleAll((yield* allOf(parameters.map((type) => this.deepMembersOf(type, false)))).flat(), "write", site.file, site.at);
    const bodies = node === undefined ? [] : yield* this.#wideBodiesOf(contract, node);
    const returned = yield* typesAtOf(
      state.world,
      bodies.flatMap((fn) => returnsOf(fn)),
    );
    state.roleAll((yield* allOf(returned.map((type) => this.deepMembersOf(type, true)))).flat(), "read", site.file, site.at);
  }

  // The parameter types of every method the contract reaches through its members and their calls' returns.
  *#bridgeParameters(contract: Type): APIRequestGenerator<readonly Type[]> {
    const out: Type[] = [];
    const seen = new Set<number>();
    for (let level: readonly Type[] = [contract]; level.length > 0; ) {
      const next: Type[] = [];
      for (const type of level.filter((candidate) => !(isPrimitive(candidate) || seen.has(candidate.id)))) {
        seen.add(type.id);
        const { parameters, held } = yield* this.#methodParts(type);
        out.push(...parameters);
        next.push(...held);
      }
      level = next;
    }
    return out;
  }

  // A type's call parameters, and what it holds: each call's awaited return and the type of each member of ours.
  *#methodParts(type: Type): APIRequestGenerator<{ readonly parameters: readonly Type[]; readonly held: readonly Type[] }> {
    const state = this.#state;
    const { checker } = state.world;
    const parameters: Type[] = [];
    const held: Type[] = [];
    for (const arm of yield* constituents(type)) {
      const signatures = yield* arm.getCallSignatures.gen();
      for (const signature of signatures) {
        for (const parameter of yield* signature.getParameters.gen()) {
          parameters.push(yield* checker.getTypeOfSymbol.gen(parameter));
        }
      }
      held.push(...(yield* this.#awaitedReturns(signatures)));
    }
    for (const member of (yield* state.membersOf(type)).filter((candidate) => candidate.declarations.some((handle) => state.resolver.ours(handle)))) {
      held.push(yield* checker.getTypeOfSymbol.gen(member));
    }
    return { parameters, held };
  }

  // The bodies of the wide methods a published value spells, in a nested handle too: a name is followed to its variable's
  // initializer, and a wide method's body is the declaration of the call its property's value types, so a shorthand to
  // an import or a destructured binding reaches the function it holds.
  *#wideBodiesOf(contract: Type, node: Node): APIRequestGenerator<readonly Node[]> {
    const state = this.#state;
    const literal = yield* this.#publishedLiteralOf(node);
    const [slot] = yield* state.slotTypesOf([contract]);
    if (literal === undefined || slot === undefined) {
      return [];
    }
    const held = literal.properties.flatMap((property) => {
      if (isPropertyAssignment(property) && isIdentifier(property.name)) {
        return [{ name: property.name.text, value: property.initializer }];
      }
      return (isShorthandPropertyAssignment(property) || isMethodDeclaration(property)) && isIdentifier(property.name)
        ? [{ name: property.name.text, value: property.name }]
        : [];
    });
    const shapes = yield* allOf(held.map(({ name }) => this.#memberShape(slot, name)));
    const wide = yield* typesAtOf(
      state.world,
      held.filter((_, at) => shapes[at] === WIDE_METHOD).map(({ value }) => value),
    );
    const signatures = (yield* allOf(wide.map((type) => type.getCallSignatures.gen()))).flat();
    const declared = yield* allOf(signatures.flatMap(({ declaration }) => (declaration === undefined ? [] : [declaration.resolve.gen()])));
    const nested = yield* allOf(
      held.flatMap(({ value }, at) => {
        const shape = shapes[at];
        return shape === undefined || shape === WIDE_METHOD || shape === null ? [] : [this.#wideBodiesOf(shape, value)];
      }),
    );
    return [...declared.filter((fn) => fn !== undefined), ...nested.flat()];
  }

  // The object literal a published value spells: itself, or the initializer of the variable a name refers to.
  *#publishedLiteralOf(node: Node): APIRequestGenerator<ObjectLiteralExpression | undefined> {
    const state = this.#state;
    const at = unwrap(node);
    if (isObjectLiteralExpression(at)) {
      return at;
    }
    if (!isIdentifier(at)) {
      return undefined;
    }
    const shorthand = isShorthandPropertyAssignment(at.parent) && sameNode(at.parent.name, at) ? at.parent : undefined;
    const [symbol] =
      shorthand === undefined ? yield* symbolsAtOf(state.world, [at]) : [yield* state.world.checker.getShorthandAssignmentValueSymbol.gen(shorthand)];
    const [handle] = symbol?.declarations ?? [];
    const declaration = handle === undefined ? undefined : yield* handle.resolve.gen();
    return declaration !== undefined && isVariableDeclaration(declaration) && declaration.initializer !== undefined
      ? yield* this.#publishedLiteralOf(declaration.initializer)
      : undefined;
  }

  // What the contract's member of this name is to the walk: a method returning a type that names none of the value's
  // members, a handle whose members the walk goes into, or neither.
  *#memberShape(contract: Type, name: string): APIRequestGenerator<typeof WIDE_METHOD | Type | null> {
    const state = this.#state;
    const { checker } = state.world;
    const member = yield* propertyNamed(checker, contract, name);
    if (member === undefined) {
      return null;
    }
    const type = yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(member));
    const signatures = yield* type.getCallSignatures.gen();
    if (signatures.length === 0) {
      return isPrimitive(type) || (yield* state.membersOf(type)).length === 0 ? null : type;
    }
    const returns = yield* this.#awaitedReturns(signatures);
    for (const returned of returns) {
      if (!(yield* opaqueSlot(state, returned))) {
        return null;
      }
    }
    return WIDE_METHOD;
  }

  // What a chase decides for the members a value holds: a read where some path reads the whole value, a send for each
  // place a path sends it on, nothing where an in-tree body drops it. Without an outcome the value is sent unclassified.
  *#settleOf(value: Type, door: boolean, site: { readonly file: string; readonly at: number }, outcome: Outcome | undefined): APIRequestGenerator<void> {
    const { read, sends, crossed } = outcome ?? UNCLASSIFIED_OUTCOME;
    if (read) {
      this.#state.roleAll(yield* this.deepMembersOf(value, door), "read", site.file, site.at);
    }
    yield* allOf(sends.map((send) => this.escapeOf(value, door, site, send)));
    if (crossed.length > 0) {
      yield* this.#crossedOf(value, site, crossed, door);
    }
  }

  // Keep the members a value carried across door sends for the crossing settle.
  *#crossedOf(value: Type, site: { readonly file: string; readonly at: number }, crossed: readonly Crossing[], door = false): APIRequestGenerator<void> {
    this.#crossings.push({ members: yield* this.deepMembersOf(value, door), site, crossed });
  }

  // Keep the members a chase carried into door sends for the crossing settle.
  #cross(members: () => readonly DeclKey[], site: { readonly file: string; readonly at: number }, crossed: readonly Crossing[]): void {
    if (crossed.length > 0) {
      this.#crossings.push({ members: members(), site, crossed });
    }
  }

  // Each crossing goes on in the listeners its send pairs with: what those chases reach takes the members, and a chase
  // that reaches nothing it can name, or that a bound stopped, leaves them unclassified.
  #settleCrossings(): void {
    const state = this.#state;
    const pending = this.#crossings.splice(0);
    const doors = this.#doors;
    const chases = state.batch(
      pending.map(function* ({ crossed }): APIRequestGenerator<Chase> {
        return joinChases(yield* allOf(crossed.map((crossing) => doors.crossedTo(crossing))));
      }),
    );
    for (const [at, { members, site }] of pending.entries()) {
      const chase = chases[at];
      if (chase === undefined) {
        continue;
      }
      if (chase.read) {
        state.roleAll(members, "read", site.file, site.at);
      }
      const unplaced = chase.stopped || (chase.to.length === 0 && !chase.read && !chase.dropped);
      for (const send of distinctSends(unplaced ? [...chase.to, UNCLASSIFIED] : chase.to)) {
        state.escapeAll(members, site, send);
      }
    }
    this.#countStops(chases);
  }

  // A chase the depth bound stopped left its value unclassified; the count says how often.
  #countStops(chases: readonly Chase[]): void {
    const stops = chases.filter(({ stopped }) => stopped).length;
    if (stops > 0) {
      this.#state.count(CHASE_STOPPED, stops);
    }
  }

  // What each escaping value's chase decides (Outcome). The chase runs whether or not the build keeps role sites, since a
  // drop or a read decides a bucket. The call a site's value is handed to takes everything inside it, but the request
  // reach marks expressions one by one, so a provider send is asked of the expression that holds the pair's own value
  // (`held`): the site's value, or the part a member path names inside its literal.
  *#destinationsOf(nodes: readonly (Node | undefined)[], held: (at: number) => Node | undefined = (at) => nodes[at]): APIRequestGenerator<readonly Outcome[]> {
    const { state } = this;
    const found = yield* allOf(nodes.map((node) => (node === undefined ? answer<Chase>(UNFOLLOWED) : sendChase(state.world, node, this.#scope))));
    this.#countStops(found);
    return found.map(({ to, dropped, read, stopped, crossed }, at) => {
      // a value that only crosses a door is placed where the crossing settles
      if (dropped || (to.length === 0 && !stopped && (read || crossed.length > 0))) {
        return { read, sends: [], crossed };
      }
      // a path the depth bound stopped is unclassified even beside the places other paths reach
      if (to.length > 0) {
        const sends = this.#requestBody(held(at), distinctSends(to));
        return { read, sends: stopped ? distinctSends([...sends, UNCLASSIFIED]) : sends, crossed };
      }
      return { read, sends: [this.#requested(held(at)) ? PROVIDER_SEND : UNCLASSIFIED], crossed };
    });
  }

  #requested(node: Node | undefined): boolean {
    return node !== undefined && this.#providerReach().has(node);
  }

  // A wire or unclassified send of a value the backends' request reach holds is the request body a provider receives, as
  // an `extraBody` record the wrapped fetch spreads into the body is. A chase the depth bound stopped stays unclassified.
  #requestBody(node: Node | undefined, sends: readonly Destination[]): readonly Destination[] {
    const toBody = (send: Destination): boolean => send.destination === WIRE || send.destination === UNCLASSIFIED.destination;
    if (!(sends.some(toBody) && this.#requested(node))) {
      return sends;
    }
    return distinctSends(sends.map((send) => (toBody(send) ? PROVIDER_SEND : send)));
  }

  // The type a `satisfies` holds each escaping value to, through parentheses: whoever takes the value takes that shape,
  // so its members are sent too.
  *#checkedTypesOf(nodes: readonly (Node | undefined)[]): APIRequestGenerator<readonly (Type | undefined)[]> {
    const checks = nodes.map((node) => {
      let at = node;
      while (at !== undefined && isParenthesizedExpression(at)) {
        at = at.expression;
      }
      return at !== undefined && isSatisfiesExpression(at) ? at.type : undefined;
    });
    const present = checks.flatMap((type) => (type === undefined ? [] : [type]));
    const types = new Map((yield* typesAtOf(this.#state.world, present)).map((type, at) => [present[at], type] as const));
    return checks.map((type) => (type === undefined ? undefined : types.get(type)));
  }

  // Where a value a pair hands on goes, chased from the value at the pair's site.
  *#pairDestinationsOf(pairs: readonly FlowPair[], scope: LinkScope): APIRequestGenerator<readonly Outcome[]> {
    return yield* this.#destinationsOf(
      pairs.map(({ site }) => scope.siteNodes.get(site)),
      (at) => {
        const pair = pairs[at];
        return pair === undefined ? undefined : heldPart(scope.siteNodes.get(pair.site), pair);
      },
    );
  }

  // The type a `satisfies` holds each pair's value to, where the value is its site's own (`{ … } satisfies View` returned
  // as `unknown`); a value the walk reached below the site's is a part of it, which the check does not hold.
  *#pairCheckedTypesOf(pairs: readonly FlowPair[], scope: LinkScope): APIRequestGenerator<readonly (Type | undefined)[]> {
    const checked = yield* this.#checkedTypesOf(pairs.map(({ site, whole }) => (whole === true ? scope.siteNodes.get(site) : undefined)));
    return pairs.map((_, at) => checked[at]);
  }

  // Note each value handed into a slot type that carries a string index signature, by the file it was handed in.
  *#recordSinksOf(file: string, handed: readonly TypePair[]): APIRequestGenerator<void> {
    const { state } = this;
    const arms = yield* allOf(handed.map(({ slot }) => stringIndexedArms(state.world.checker, slot)));
    for (const [at, { value }] of handed.entries()) {
      for (const id of arms[at] ?? []) {
        const key = `${file}|${String(id)}`;
        const sunk = this.#sinks.get(key) ?? [];
        sunk.push(value);
        this.#sinks.set(key, sunk);
      }
    }
  }

  /** The value types handed in `file` into any of the string-indexed slot types `ids`. */
  sunkInto(file: string, ids: readonly number[]): readonly Type[] {
    return ids.flatMap((id) => this.#sinks.get(`${file}|${String(id)}`) ?? []);
  }

  // The backends' request reach over the program's production files, made once.
  #providerReach(): ProviderReach {
    const { world } = this.#state;
    this.#reach ??= providerReach(world, new Set(world.files.map((source) => world.fileOfSource(source)).filter(isProduction)));
    return this.#reach;
  }

  // A tuple spread into a call's arguments (`(...args) => f(...args)`) fills the parameters it lands on, element by
  // element; a list spread onto a rest parameter (`rows.push(...more)`) fills the rest list, its elements each the
  // parameter's element; any other array of unknown length stays a whole hand-off.
  *#spreadPairsOf(
    handed: readonly HandedWhole[],
    values: readonly (Type | undefined)[],
  ): APIRequestGenerator<{ readonly pairs: readonly FlowPair[]; readonly paired: ReadonlySet<number> }> {
    const rest = yield* this.#restSpreadsOf(handed, values);
    const tuples = yield* this.#tupleSpreadsOf(handed, values);
    return { pairs: [...tuples.pairs, ...rest.pairs], paired: new Set([...tuples.paired, ...rest.paired]) };
  }

  // A list spread whose call lands it on the resolved signature's rest parameter: the rest list's instantiated type is
  // its slot.
  *#restSpreadsOf(
    handed: readonly HandedWhole[],
    values: readonly (Type | undefined)[],
  ): APIRequestGenerator<{ readonly pairs: readonly FlowPair[]; readonly paired: ReadonlySet<number> }> {
    const state = this.#state;
    const { checker } = state.world;
    const asks = handed.flatMap((entry, x) => {
      const value = values[x];
      return entry.spread && entry.call !== undefined && value !== undefined && !value.isTupleType()
        ? [{ x, call: entry.call, value, site: entry.node.pos }]
        : [];
    });
    const signatures = yield* allOf(asks.map(({ call }) => checker.getResolvedSignature.gen(call.node)));
    const parameters = yield* allOf(
      asks.map((_, y) => {
        const signature = signatures[y];
        return signature?.hasRestParameter === true ? signature.getParameters.gen() : answer<readonly NativeSymbol[]>([]);
      }),
    );
    const restAt = asks.map(({ call }, y) => {
      const list = parameters[y] ?? [];
      return list.length > 0 && call.index >= list.length - 1 ? list.at(-1) : undefined;
    });
    const slots = yield* allOf(
      restAt.map((parameter) => (parameter === undefined ? answer<Type | undefined>(undefined) : checker.getTypeOfSymbol.gen(parameter))),
    );
    // an opaque rest element (`console.log(...values)`) takes the list whole, and it escapes as before
    const elements = yield* allOf(slots.map((slot) => (slot?.isTypeReference() === true ? checker.getTypeArguments.gen(slot) : answer<readonly Type[]>([]))));
    yield* this.#opaqueTypesOf(elements.flatMap((list) => list.slice(0, 1)));
    const pairs: FlowPair[] = [];
    const paired = new Set<number>();
    for (const [y, { x, value, site }] of asks.entries()) {
      const slot = slots[y];
      const [element] = elements[y] ?? [];
      if (slot !== undefined && element !== undefined && this.#opaque.get(element.id) !== true) {
        pairs.push({ slot, value, site });
        paired.add(x);
      }
    }
    return { pairs, paired };
  }

  *#tupleSpreadsOf(
    handed: readonly HandedWhole[],
    values: readonly (Type | undefined)[],
  ): APIRequestGenerator<{ readonly pairs: readonly FlowPair[]; readonly paired: ReadonlySet<number> }> {
    const state = this.#state;
    const { checker } = state.world;
    const asks = handed.flatMap((entry, x) => {
      const value = values[x];
      return entry.spread && entry.call !== undefined && value?.isTupleType() === true ? [{ x, call: entry.call, value, site: entry.node.pos }] : [];
    });
    const signatures = yield* allOf(asks.map(({ call }) => checker.getResolvedSignature.gen(call.node)));
    const elements = yield* allOf(asks.map(({ value }) => checker.getTypeArguments.gen(value)));
    const slots = yield* allOf(
      asks.map(({ call }, y) => {
        const signature = signatures[y];
        const count = elements[y]?.length ?? 0;
        return allOf(
          Array.from({ length: count }, (_, k) => (signature === undefined ? answer(undefined) : declaredParameterType(state, signature, call.index + k))),
        );
      }),
    );
    const pairs: FlowPair[] = [];
    for (const [y, { site }] of asks.entries()) {
      for (const [k, value] of (elements[y] ?? []).entries()) {
        const slot = slots[y]?.[k];
        if (slot !== undefined) {
          pairs.push({ slot, value, site });
        }
      }
    }
    return { pairs, paired: new Set(asks.filter((_, y) => (slots[y] ?? []).some((slot) => slot !== undefined)).map(({ x }) => x)) };
  }

  // A call zod declares takes its argument as schema input, not as a send (the module header holds the reason); a value
  // the schema returns as its output still fills its slot. A validator's first argument is kept apart as `validated`.
  *#zodCallsDroppedOf(
    handed: readonly HandedWhole[],
  ): APIRequestGenerator<{ readonly kept: readonly HandedWhole[]; readonly validated: readonly HandedWhole[] }> {
    const names = handed.map(({ call }) => {
      const name = calleeName(call?.node);
      return name !== undefined && "text" in name && typeof name.text === "string" && ZOD_OUTPUT_VALUES.has(name.text) ? undefined : name;
    });
    const asked = names.flatMap((name) => (name === undefined ? [] : [name]));
    const symbols = yield* symbolsAtOf(this.#state.world, asked);
    const zod = yield* this.#state.world.fromPackageOf(
      symbols.map((symbol) => symbol?.declarations ?? []),
      ZOD_PACKAGE,
    );
    const calls = new Set(asked.filter((_, at) => zod[at] === true));
    const dropped = (at: number): boolean => {
      const name = names[at];
      return name !== undefined && calls.has(name);
    };
    return {
      kept: handed.filter((_, at) => !dropped(at)),
      validated: handed.filter(({ call, spread }, at) => {
        const name = names[at];
        return dropped(at) && !spread && call?.index === 0 && name !== undefined && isIdentifier(name) && ZOD_PARSES.has(name.text);
      }),
    };
  }

  // A typed value a zod validator takes fills the validated schema's input as its slot (the module header holds the reason).
  *#validatedPairsOf(validated: readonly HandedWhole[], file: string): APIRequestGenerator<readonly FlowPair[]> {
    const { state } = this;
    // a literal is typed by the schema's input where it is written (slots.ts validatedSlots)
    const candidates = validated.flatMap(({ node, call }) => {
      const callee = call?.node.expression;
      if (callee === undefined || !isPropertyAccessExpression(callee) || isObjectLiteralExpression(unwrap(node))) {
        return [];
      }
      return [{ node, schema: callee.expression, call: callee.parent, safe: ZOD_SAFE_PARSES.has(callee.name.text) }];
    });
    const uses = yield* parseUsesOf(state, candidates);
    const asks = candidates.flatMap((ask, at) => {
      const use = uses[at];
      return use === undefined || use === "none" ? [] : [{ ...ask, use }];
    });
    const values = yield* typesAtOf(
      state.world,
      asks.map(({ node }) => node),
    );
    const outputs = asks.flatMap((ask, at) => (ask.use === "output" ? [{ ...ask, value: values[at] }] : []));
    const verdicts = asks.flatMap((ask, at) => (ask.use === "verdict" ? [{ ...ask, value: values[at] }] : []));
    const schemas = yield* typesAtOf(
      state.world,
      outputs.map(({ schema }) => schema),
    );
    const inputs = yield* allOf(schemas.map((schema) => schemaInput(state, schema)));
    yield* this.#callbackReadsOf(verdicts, file);
    return outputs.flatMap(({ node, value }, at) => {
      const slot = inputs[at];
      return value === undefined || slot === undefined || isPrimitive(value) ? [] : [{ slot, value, site: node.pos, holder: [] }];
    });
  }

  // A site that reads only a validator's verdict reads, of the value it hands in, the members the schema's own callbacks
  // read: a refine's read decides the verdict the site acts on (the module header holds the ruling).
  *#callbackReadsOf(
    verdicts: readonly { readonly node: Expression; readonly schema: Expression; readonly value: Type | undefined }[],
    file: string,
  ): APIRequestGenerator<void> {
    const { state } = this;
    const symbols = yield* symbolsAtOf(
      state.world,
      verdicts.map(({ schema }) => schema),
    );
    const handles = symbols.map((symbol) => (symbol?.declarations ?? []).filter((handle) => state.resolver.ours(handle)));
    const declared = yield* allOf(handles.flat().map((handle) => handle.resolve.gen()));
    let next = 0;
    const reads = verdicts.flatMap(({ node, value }, at) => {
      const roots = declared.slice(next, next + (handles[at]?.length ?? 0)).flatMap((root) => (root === undefined ? [] : [root]));
      next += handles[at]?.length ?? 0;
      return value === undefined || isPrimitive(value) ? [] : callbackReadNames(roots).map((read) => ({ ...read, value, at: node.pos }));
    });
    const held = yield* allOf(reads.map(({ value, path }) => typeAtPath(state, value, path)));
    const named = reads.flatMap(({ name, at }, y) => (held[y] ?? []).map((type) => ({ type, name, at })));
    const members = yield* state.slotMembersOf(named);
    for (const [y, { at }] of named.entries()) {
      state.roleAll(members[y] ?? [], "read", file, at);
    }
  }

  // The arguments of a library call: `library` holds each, `generic` those the signature takes as a type parameter it
  // declares itself (`c.json<T>(object: T)`, `Response.json`). There the contextual type is the inferred
  // instantiation, the value's own type, so only the declaration shows the slot is opaque. A type parameter an outer
  // declaration binds (a state setter's `Dispatch<A>`, `Map<K, V>.set`) was fixed where its holder was typed, so the
  // contextual type is that instantiation and the value pairs with it. Our own generic functions keep flowing, as their
  // bodies are walked.
  *#libraryCallsOf(handed: readonly HandedWhole[]): APIRequestGenerator<{ readonly library: ReadonlySet<number>; readonly generic: ReadonlySet<number> }> {
    const state = this.#state;
    const { checker } = state.world;
    const asks = handed.flatMap(({ call }, x) => (call === undefined ? [] : [{ x, call }]));
    const signatures = yield* allOf(asks.map(({ call }) => checker.getResolvedSignature.gen(call.node)));
    const library = asks.flatMap((ask, y) => {
      const signature = signatures[y];
      const declaration = signature?.declaration;
      return signature === undefined || declaration === undefined || state.resolver.ours(declaration) ? [] : [{ ...ask, signature }];
    });
    const own = yield* allOf(library.map(({ signature, call }) => ownTypeParameter(state, signature, call.index)));
    return { library: new Set(library.map(({ x }) => x)), generic: new Set(library.flatMap(({ x }, y) => (own[y] === true ? [x] : []))) };
  }

  // The held values whose property a library signature declares as a bare type parameter of its own, before
  // instantiation (`ownTypeParameter` holds why an outer one pairs instead).
  *#libraryInferred(held: readonly (HeldInArgument | undefined)[]): APIRequestGenerator<ReadonlySet<number>> {
    const state = this.#state;
    const asks = held.flatMap((entry, x) => (entry === undefined ? [] : [{ x, entry }]));
    const signatures = yield* allOf(asks.map(({ entry }) => state.world.checker.getResolvedSignature.gen(entry.call)));
    const declared = yield* allOf(
      asks.map(({ entry }, y) => {
        const signature = signatures[y];
        return signature?.declaration === undefined || state.resolver.ours(signature.declaration)
          ? answer(undefined)
          : ownedTypeParameter(signature, declaredPropertyType(state, signature, entry));
      }),
    );
    return new Set(asks.flatMap(({ x }, y) => (declared[y] === true ? [x] : [])));
  }

  // `globalThis.x = v` on a global our own `declare global` declares: published to readers outside the program (a
  // browser console, a test driver's evaluate).
  *#publishedOf(sites: FileSites): APIRequestGenerator<readonly HandedWhole[]> {
    const { state } = this;
    const targets = sites.globalAssigns.map(({ target }) => (isPropertyAccessExpression(target) ? target.name : target));
    const symbols = yield* symbolsAtOf(state.world, targets);
    const asks = symbols.flatMap((symbol, x) => (symbol?.declarations ?? []).map((handle) => ({ x, handle })));
    const nodes = yield* allOf(asks.map(({ handle }) => handle.resolve.gen()));
    const published = new Set(asks.flatMap(({ x }, y) => (insideGlobalScope(nodes[y]) ? [x] : [])));
    return sites.globalAssigns.flatMap(({ value }, x) => (published.has(x) ? [{ node: value, spread: false, door: true }] : []));
  }

  /** What the checker says of a file's flow sites, but for those whose value `held` answers true for, a message door's
   *  send, paired later (message-doors.ts). A value flows into a typed slot: a variable's annotation, or the contextual
   *  type of the value or of its holder. A conditional's branches, and the operands of `??` and `||`, each fill the slot:
   *  their union can collapse (`checked ? view : value` into `unknown` is `unknown`), which would hide a branch's members
   *  from the walk. */
  *flowSites(fileSites: FileSites, held: (node: Node) => boolean): APIRequestGenerator<FlowSiteAsks> {
    const { state } = this;
    const { world } = state;
    const names = libraryNames(world);
    // the platform's global object filling a slot, `let holder: object = globalThis`, moves nothing (`platformGlobal`)
    const sites = fileSites.flowSites.flatMap((site) =>
      held(site.value) ? [] : branchesOf(site.value).flatMap((value) => (boundGlobal(value, names) ? [] : [{ ...site, value, whole: site.value }])),
    );
    const declared = sites.flatMap((site, at) => (site.slot === "declared" ? [{ at, node: site.holder }] : []));
    const contextual = sites.flatMap((site, at) => (site.slot === "declared" ? [] : [{ at, node: site.slot === "holder" ? site.holder : site.value }]));
    // a list assigned into a member is the list the member holds, so a push through the member adds to it
    const assigned = sites.flatMap((site, at) => {
      const member = assignedMember(site.whole);
      return member === undefined ? [] : [{ at, node: member }];
    });
    const [valueTypes, declaredTypes, contextualTypes, variableSymbols, memberSymbols] = yield* all(
      typesAtOf(
        world,
        sites.map(({ value }) => value),
      ),
      typesAtOf(
        world,
        declared.map(({ node }) => node),
      ),
      state.contextualTypesOf(contextual.map(({ node }) => node)),
      symbolsAtOf(
        world,
        declared.map(({ node }) => node),
      ),
      symbolsAtOf(
        world,
        assigned.map(({ node }) => node),
      ),
    );
    // a value inside a literal handed to a library signature's bare type parameter (`tv({ variants: { ink: table } })`)
    // takes its contextual type from its own inference, so its slot is itself: the library takes it whole, as a value
    // handed straight to that parameter does
    const [values, inferred, variables, members] = yield* all(
      // the left of `??` or `||` fills the slot only when it holds a value, so it fills it without null and undefined
      state.slotTypesOf(valueTypes),
      this.#libraryInferred(sites.map((site) => (site.slot === "contextual" ? argumentHolding(site.whole) : undefined))),
      state.declarationsOf(variableSymbols),
      state.declarationsOf(memberSymbols),
    );
    const slots = new Map<number, Type | undefined>([
      ...declared.map(({ at }, y) => [at, declaredTypes[y]] as const),
      ...contextual.map(({ at }, y) => [at, contextualTypes[y]] as const),
    ]);
    const holders = new Map([
      ...declared.map(({ at }, y) => [at, variables[y] ?? []] as const),
      ...assigned.map(({ at }, y) => [at, members[y] ?? []] as const),
    ]);
    return { file: fileSites.file, sites, values, slots, inferred, holders };
  }

  // A flow site's pairs, but for a site inside a value `taken` holds; a value a library infers its own slot from escapes
  // whole there.
  *#flowPairsOf({ file, sites, values, slots, inferred, holders }: FlowSiteAsks, taken: (node: Node) => boolean): APIRequestGenerator<readonly FlowPair[]> {
    const pairs: FlowPair[] = [];
    // every inferred site escapes together: in turn, a file's rounds would grow with its sites
    const escapes: APIRequestGenerator<void>[] = [];
    for (const [at, site] of sites.entries()) {
      const slot = slots.get(at);
      const value = values[at];
      if (taken(site.whole)) {
        continue;
      }
      if (value !== undefined && inferred.has(at) && !isPrimitive(value)) {
        escapes.push(this.escapeOf(value, false, { file, at: site.value.pos }, UNCLASSIFIED));
      } else if (slot !== undefined && value !== undefined) {
        pairs.push({ slot, value, site: site.value.pos, holder: holders.get(at) ?? [] });
      }
    }
    yield* allOf(escapes);
    return pairs;
  }

  // A flow carries the value itself: through a promise to what it resolves to, through a list to its elements, and a
  // function value filling a function-typed slot pairs each parameter backwards (what a caller writes into the slot's
  // parameter is what the implementation's parameter reads) and the return forwards.
  // The walk is a worklist that ends on its seen-set (stepKey) and at a recursive alias's re-entry (#aliasesBelow): a
  // recursive generic instantiates a new type at every level (`Deep<Box<T>>`), so a type key never repeats, while its
  // declarations do.
  // The walk reads types alone, so it runs once per slot, value, holder and whether it tracks the site's own value, and
  // each file places its leaves at its own site.
  *#operands({ slot, value, site, whole, holder, path }: FlowPair, file: string): APIRequestGenerator<readonly FlowPair[]> {
    // a step that keeps the value (an arm of the slot or of the value) leaves it the site's own, and a list element step
    // reaches its elements, one list deeper; any other step reaches a part of it
    // a part a member path names stays that part through the same steps
    const part = partOf(whole, path);
    const tracks = tracksOwn(whole, part);
    const key = `${String(slot.id)}>${String(value.id)}|${String(tracks)}|${holder?.join(",") ?? ""}`;
    const walk = yield* sharedOf(this.#operandWalks, key, () => this.#operandWalkOf({ slot, value }, tracks, holder));
    for (const pushed of walk.pushed) {
      this.#pushedInto.push({ ...pushed, site, file });
    }
    return walk.leaves.map(({ pair, depth }) => leafPair(pair, site, depth, part));
  }

  // One pair's flow walk by its types alone: the leaf pairs, each with how many lists down from the pair's value it sits
  // when the walk tracks that value, and each list element's way back.
  *#operandWalkOf({ slot, value }: TypePair, tracks: boolean, holder: readonly DeclKey[] | undefined): APIRequestGenerator<OperandWalk> {
    const { checker } = this.#state.world;
    this.#gauges.operandWalks += 1;
    const own = new Map<number, number>(tracks ? [[((yield* checker.getAwaitedType.gen(value)) ?? value).id, 0]] : []);
    const seen = new Set<string>();
    const visits = this.#visitTally();
    const leaves: OperandWalk["leaves"][number][] = [];
    const pushed: OperandWalk["pushed"][number][] = [];
    const work: Step[] = [{ slot, value, at: ROOT_STEP }];
    let widest = 0;
    for (let next = work.pop(); next !== undefined; next = work.pop()) {
      const a = (yield* checker.getAwaitedType.gen(next.slot)) ?? next.slot;
      const b = (yield* checker.getAwaitedType.gen(next.value)) ?? next.value;
      if (a.id === b.id) {
        continue;
      }
      const [slotDeclaration, valueDeclaration] = [yield* declarationOf(a), yield* declarationOf(b)];
      const pair = stepKey(a, b, `${slotDeclaration}>${valueDeclaration}`, next.at);
      if (seen.has(pair)) {
        continue;
      }
      seen.add(pair);
      const aliases = yield* this.#aliasesBelow(a, b, next.aliases ?? NO_ALIASES);
      if (aliases === null) {
        continue;
      }
      visits.add(slotDeclaration);
      // the binding holds the list only while the walk stays on the value itself: a list reached through an element or a
      // member is held by something else
      const inner = yield* this.#innerOperands(a, b, heldBy(next.at.kind, holder));
      if (inner === null) {
        leaves.push({ pair: { slot: a, value: b }, depth: own.get(b.id) });
      } else {
        keepOwn(own, b, inner);
        pushed.push(...inner.flatMap((step) => (step.at.kind === "pushed" ? [{ holder: step.holder ?? [], slot: step.slot, value: step.value }] : [])));
        work.push(...inner.filter((step) => step.at.kind !== "pushed").map((step) => ({ ...step, aliases })));
      }
      widest = Math.max(widest, work.length);
      this.#gauges.operandWidest = Math.max(this.#gauges.operandWidest, work.length);
    }
    this.#traceWalk(`${String(slot.id)}>${String(value.id)}`, seen.size, widest, visits.counts);
    return { leaves, pushed };
  }

  // The alias pairs a step's children are below, or null when the step re-enters one it is already below. A recursive
  // alias's body instantiates the alias again (`type Nest<T> = readonly (Nest<Box<T>> | T)[]`), so its element, argument
  // or arm is a larger type, never a part, and an id key never repeats: the walk stops where a level's alias pair is
  // made of the same declarations as one above it (aliasOf). That level pairs only declarations a level above paired,
  // so no flow is lost, and the walk ends because the program has finitely many declarations.
  *#aliasesBelow(a: Type, b: Type, above: ReadonlySet<string>): APIRequestGenerator<ReadonlySet<string> | null> {
    const [slotAlias, valueAlias] = [yield* aliasOf(a), yield* aliasOf(b)];
    if (slotAlias === null || valueAlias === null) {
      this.#gauges.operandSteps += 1;
      return above;
    }
    const entered = `${slotAlias}>${valueAlias}`;
    if (above.has(entered)) {
      this.#gauges.reentries += 1;
      return null;
    }
    this.#gauges.operandSteps += 1;
    return new Set([...above, entered]);
  }

  // How often a walk meets each slot declaration, counted only for the flow-walk trace.
  #visitTally(): { readonly add: (key: string) => void; readonly counts: ReadonlyMap<string, number> } {
    if (this.#walkTrace === null) {
      return NO_TALLY;
    }
    const counts = new Map<string, number>();
    const add = (key: string): void => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    return { add, counts };
  }

  // The flow-walk trace logs each walk that visits more pairs than any before it, with the declarations it met most. A
  // walk is shared by every file that reaches its pair, so the trace names the pair's type ids.
  #traceWalk(pair: string, pairs: number, widest: number, visits: ReadonlyMap<string, number>): void {
    if (this.#walkTrace === null || pairs <= this.#walkTrace.record) {
      return;
    }
    this.#walkTrace.record = pairs;
    const top = [...visits].sort(([, a], [, b]) => b - a).slice(0, TRACE_TOP);
    this.#state.session.log(
      `trace flow-walk ${pair} ${String(pairs)} pairs, widest worklist ${String(widest)}: ${top.map(([key, count]) => `${key} x${String(count)}`).join(", ")}`,
    );
  }

  // The steps one slot and value pair flows through, or null when the pair is itself a leaf.
  *#innerOperands(a: Type, b: Type, holder: readonly DeclKey[] | undefined): APIRequestGenerator<readonly Step[] | null> {
    const arms = yield* this.#armSteps(a, b);
    if (arms !== null) {
      return arms;
    }
    const lists = yield* this.#listSteps(a, b, holder);
    if (lists !== null) {
      return lists;
    }
    const instances = yield* this.#sameGeneric(a, b);
    if (instances !== null) {
      const variances = instances.generic === undefined ? [] : yield* this.#variances.of(instances.generic);
      return instances.value.flatMap((argument, at): Step[] => {
        const slotArgument = instances.slot[at];
        if (slotArgument === undefined) {
          return [];
        }
        const step = { kind: "argument", name: String(at) } as const;
        const forward = { slot: slotArgument, value: argument, at: step };
        const backward = { slot: argument, value: slotArgument, at: step };
        const variance = variances[at - instances.outer] ?? "none";
        if (variance === "in") {
          return [backward];
        }
        return variance === "both" ? [forward, backward] : [forward];
      });
    }
    const counterparts = yield* this.#libraryCounterparts(a, b);
    if (counterparts !== null) {
      return counterparts;
    }
    const pairs = signaturePairs(yield* a.getCallSignatures.gen(), yield* b.getCallSignatures.gen());
    if (pairs.length === 0) {
      return null;
    }
    const steps: Step[] = [];
    for (const [slotSignature, valueSignature] of pairs) {
      steps.push(...(yield* this.#signatureOperands(slotSignature, valueSignature)));
    }
    return steps;
  }

  // The element steps of a list into a list slot, or null when either side is no list. A tuple fills a tuple slot
  // position by position, as fflate's `[Uint8Array, ZipOptions]` file entry is read.
  *#listSteps(a: Type, b: Type, holder: readonly DeclKey[] | undefined): APIRequestGenerator<readonly Step[] | null> {
    const { checker } = this.#state.world;
    const step = { kind: "element", name: "" } as const;
    if (a.isTupleType() && b.isTupleType()) {
      const slotElements = yield* checker.getTypeArguments.gen(a);
      const valueElements = yield* checker.getTypeArguments.gen(b);
      return valueElements.flatMap((value, at): Step[] => {
        const slot = slotElements[at];
        return slot === undefined ? [] : [{ slot, value, at: step }];
      });
    }
    if (!(a.isTypeReference() && b.isTypeReference() && (yield* checker.isArrayLikeType.gen(a)) && (yield* checker.isArrayLikeType.gen(b)))) {
      return null;
    }
    // a tuple's type arguments are its elements, each its own type, where a list's one argument is every element's: a
    // tuple handed to a list slot, as `[…] as const satisfies readonly Row[]` checks it, fills the slot with each element
    const elementsA = a.isTupleType() ? yield* checker.getTypeArguments.gen(a) : (yield* checker.getTypeArguments.gen(a)).slice(0, 1);
    const elementsB = b.isTupleType() ? yield* checker.getTypeArguments.gen(b) : (yield* checker.getTypeArguments.gen(b)).slice(0, 1);
    // the element's way back holds only where something writes into the binding that holds this list, known once every
    // file is walked (settle)
    const back = holder !== undefined && holder.length > 0 && (yield* this.#mutableArray(a)) ? holder : null;
    return elementsA.flatMap((elementA) =>
      elementsB.flatMap((elementB): Step[] => {
        const forward = { slot: elementA, value: elementB, at: step };
        return back === null ? [forward] : [forward, { slot: elementB, value: elementA, at: { kind: "pushed", name: "" }, holder: back }];
      }),
    );
  }

  // Whether a list slot is the platform's mutable `Array`: what is pushed through it lands in the list handed in, so its
  // element pairs both ways. A readonly list or a tuple only hands its elements out.
  // A list receiver's type without the `undefined` an optional member adds, as `ctx.rows?.push(row)` reads it.
  *#mutableList(type: Type): APIRequestGenerator<boolean> {
    const list = type.isUnionType() ? yield* this.#state.world.checker.getNonNullableType.gen(type) : type;
    return list.isTypeReference() && (yield* this.#mutableArray(list));
  }

  *#mutableArray(slot: TypeReference): APIRequestGenerator<boolean> {
    const symbol = yield* (yield* slot.getTarget.gen()).getSymbol.gen();
    return symbol?.name === MUTABLE_ARRAY && !symbol.declarations.some((handle) => this.#state.resolver.ours(handle));
  }

  // The arms a pair splits into, or null when neither side splits. A union value fills the slot arm by arm, so an arm
  // that is a list or a generic reaches its elements and arguments (`Row[] | undefined` into `readonly Row[] | undefined`);
  // a union slot takes a value that is no union into its object arms.
  *#armSteps(a: Type, b: Type): APIRequestGenerator<readonly Step[] | null> {
    if (b.isUnionType()) {
      const steps: Step[] = [];
      for (const arm of (yield* b.getTypes.gen()).filter((candidate) => !isPrimitive(candidate))) {
        steps.push(...(yield* this.#slotArmsTaking(a, arm)).map((slot) => ({ slot, value: arm, at: VALUE_ARM_STEP })));
      }
      return steps;
    }
    const slotArms = yield* this.#objectArms(a, b);
    return slotArms === null ? null : slotArms.map((arm) => ({ slot: arm, value: b, at: SLOT_ARM_STEP }));
  }

  // The object arms of a union slot one arm of a union value fills: those it is assignable to, so an iterator's yield
  // result never lands in its return result's `any`. A slot that is no union, or no arm of which takes the value arm,
  // is filled whole.
  *#slotArmsTaking(slot: Type, arm: Type): APIRequestGenerator<readonly Type[]> {
    if (!slot.isUnionType()) {
      return [slot];
    }
    const { checker } = this.#state.world;
    const taking: Type[] = [];
    for (const slotArm of (yield* slot.getTypes.gen()).filter((candidate) => !isPrimitive(candidate))) {
      if (yield* checker.isTypeAssignableTo.gen(arm, slotArm)) {
        taking.push(slotArm);
      }
    }
    return taking.length === 0 ? [slot] : taking;
  }

  // A union slot (`string | Block[]`) is filled by whichever of its object arms the value lands in; null when the slot
  // is no union of object arms or the value is a union itself.
  *#objectArms(slot: Type, value: Type): APIRequestGenerator<readonly Type[] | null> {
    if (!slot.isUnionType() || value.isUnionType()) {
      return null;
    }
    const arms = (yield* slot.getTypes.gen()).filter((arm) => !isPrimitive(arm));
    return arms.length > 1 || (arms.length === 1 && arms[0]?.id !== slot.id) ? arms : null;
  }

  // Two instantiations of one generic, an interface's or an alias's (`Token<A>` into `Token<B>`): their type arguments,
  // with the generic whose variance decides which way each pair flows. An interface or class declared inside a generic
  // function leads its type arguments with the enclosing type parameters it references (`outer` of them), which its
  // declaration does not list; an alias's arguments are its own.
  *#sameGeneric(
    slot: Type,
    value: Type,
  ): APIRequestGenerator<{
    readonly slot: readonly Type[];
    readonly value: readonly Type[];
    readonly generic: NativeSymbol | undefined;
    readonly outer: number;
  } | null> {
    const { checker } = this.#state.world;
    if (slot.isTypeReference() && value.isTypeReference()) {
      const [slotTarget, valueTarget] = [yield* slot.getTarget.gen(), yield* value.getTarget.gen()];
      if (slotTarget.id === valueTarget.id) {
        return {
          slot: yield* checker.getTypeArguments.gen(slot),
          value: yield* checker.getTypeArguments.gen(value),
          generic: yield* slotTarget.getSymbol.gen(),
          outer: (yield* slotTarget.getOuterTypeParameters.gen()).length,
        };
      }
    }
    const [slotAlias, valueAlias] = [yield* slot.getAliasSymbol.gen(), yield* value.getAliasSymbol.gen()];
    if (slotAlias === undefined || valueAlias === undefined || slotAlias.id !== valueAlias.id) {
      return null;
    }
    return { slot: yield* slot.getAliasTypeArguments.gen(), value: yield* value.getAliasTypeArguments.gen(), generic: slotAlias, outer: 0 };
  }

  // Two library generics of different targets (a `Map` into a `ReadonlyMap` slot): no member of either is ours to pair,
  // so each slot member's type flows from the value's same-named member, which carries the type arguments through. An
  // optional member pairs without its undefined: a present value is what fills it (TanStack's `mutationFn?`).
  *#libraryCounterparts(slot: Type, value: Type): APIRequestGenerator<readonly Step[] | null> {
    const { checker } = this.#state.world;
    if (!(value.isTypeReference() && (yield* this.#libraryShaped(slot)) && (yield* this.#libraryShaped(value)))) {
      return null;
    }
    // members pair by their escaped name, which a well-known symbol key (`[Symbol.iterator]`) has and a display name lacks
    const valueMembers = new Map((yield* checker.getPropertiesOfType.gen(value)).map((member) => [member.escapedName, member] as const));
    const out: Step[] = [];
    for (const member of yield* checker.getPropertiesOfType.gen(slot)) {
      const counterpart = valueMembers.get(member.escapedName);
      if (counterpart !== undefined) {
        out.push({
          slot: yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(member)),
          value: yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(counterpart)),
          at: { kind: "member", name: member.name },
        });
      }
    }
    return out;
  }

  // A library generic's instance, or a type that only picks a library's members (`Pick<UseMutationOptions<D, E, V>,
  // "mutationFn">`, as the client's mutation factory spells its options): no member of it is ours to pair.
  *#libraryShaped(type: Type): APIRequestGenerator<boolean> {
    const ours = (symbol: NativeSymbol | undefined): boolean => symbol === undefined || symbol.declarations.some((handle) => this.#state.resolver.ours(handle));
    if (type.isTypeReference()) {
      return !ours(yield* (yield* type.getTarget.gen()).getSymbol.gen());
    }
    if (!(type.isIntersectionType() || hasFlag(type.flags, TypeFlags.Object))) {
      return false;
    }
    const members = yield* this.#state.world.checker.getPropertiesOfType.gen(type);
    return members.length > 0 && members.every((member) => member.declarations.length > 0 && !ours(member));
  }

  *#signatureOperands(slot: Signature, value: Signature): APIRequestGenerator<readonly Step[]> {
    const { checker } = this.#state.world;
    const slotParameters = yield* slot.getParameters.gen();
    const valueParameters = yield* value.getParameters.gen();
    const own = new Set((yield* value.getTypeParameters.gen()).map(({ id }) => id));
    const out: Step[] = [];
    for (let at = 0; at < Math.min(slotParameters.length, valueParameters.length); at++) {
      const slotParameter = slotParameters[at];
      const valueParameter = valueParameters[at];
      if (slotParameter !== undefined && valueParameter !== undefined) {
        const taken = yield* checker.getTypeOfSymbol.gen(valueParameter);
        // a generic op's own type parameter (`<E extends Frame>(exec: E)`) binds to the argument and holds what its
        // constraint requires, so the body reads the argument through the constraint
        const constraint = taken.isTypeParameter() && own.has(taken.id) ? yield* taken.getConstraint.gen() : undefined;
        out.push({
          slot: constraint ?? taken,
          value: yield* checker.getTypeOfSymbol.gen(slotParameter),
          at: { kind: "parameter", name: String(at) },
        });
      }
    }
    out.push({ slot: yield* slot.getReturnType.gen(), value: yield* value.getReturnType.gen(), at: { kind: "return", name: "" } });
    return out;
  }

  // One level of member pairs: each slot member and the value's same-named member. A pair's own member types flow as a
  // pair too (a port's op filled by another service's op), so the next level is returned until no pair is new.
  *#linkLevelOf(raw: readonly FlowPair[], scope: LinkScope, claims: { fresh: number; repeat: number }): APIRequestGenerator<readonly FlowPair[]> {
    const { state } = this;
    const { file } = scope;
    const leaves = yield* allOf(raw.map((pair) => this.#operands(pair, file)));
    const unwrapped = leaves.flat();
    const modelRead = yield* this.#modelReadLeavesOf(raw, leaves, scope);
    // a value landing, after unwrapping, in a slot that names none of its members escapes whole, as an opaque argument does
    yield* this.#opaqueTypesOf(unwrapped.map(({ slot }) => slot));
    const pairs: FlowPair[] = [];
    const escaping: FlowPair[] = [];
    for (const pair of unwrapped) {
      if (this.#opaque.get(pair.slot.id) !== true) {
        pairs.push(pair);
      } else if (!(isPrimitive(pair.value) || scope.heldTypes.has(pair.value.id))) {
        escaping.push(pair);
      }
    }
    yield* this.#settleEscapesOf(
      escaping.filter((pair) => !modelRead.has(pair)),
      scope,
    );
    const modelLeaves = escaping.filter((leaf) => modelRead.has(leaf));
    const modelMembers = yield* allOf(modelLeaves.map((pair) => this.deepMembersOf(pair.value, false)));
    for (const [y, pair] of modelLeaves.entries()) {
      state.roleAll(modelMembers[y] ?? [], "read", file, pair.site);
    }
    // a union value fills the slot arm by arm: each object arm pairs its own members with the slot's
    const unions = pairs.filter(({ value }) => value.isUnionType());
    const arms = yield* allOf(unions.map(({ value }) => constituents(value)));
    const expanded = [
      ...pairs.filter(({ value }) => !value.isUnionType()),
      ...unions.flatMap(({ slot, site, holder }, y) =>
        (arms[y] ?? []).filter((arm) => !isPrimitive(arm)).map((value) => ({ slot, value, site, ...(holder === undefined ? {} : { holder }) })),
      ),
    ];
    // each file claims its own pairs, so every file that hands a pair on keeps its own sites for it, whichever file
    // reached the pair first
    const done = claimsOf(this.#done, file);
    const claimed = new Map(
      expanded.flatMap((pair) => {
        const claim = this.#claimId(this.#pairKey(pair, scope));
        return this.#isFresh(pair, claim, done) ? [[claim, pair] as const] : [];
      }),
    );
    const repeats = expanded.length - claimed.size;
    claims.fresh += claimed.size;
    claims.repeat += repeats;
    this.#gauges.fresh += claimed.size;
    this.#gauges.repeat += repeats;
    for (const claim of claimed.keys()) {
      done.add(claim);
    }
    return yield* this.#memberPairsOf([...claimed.values()], scope);
  }

  // Each escaping pair's value, and the type a `satisfies` checks it against, settled where its chase decides.
  *#settleEscapesOf(escaping: readonly FlowPair[], scope: LinkScope): APIRequestGenerator<void> {
    const { file } = scope;
    const outcomes = yield* this.#pairDestinationsOf(escaping, scope);
    const checked = yield* this.#pairCheckedTypesOf(escaping, scope);
    yield* this.#recordSinksOf(file, escaping);
    yield* allOf(
      escaping.flatMap((pair, y) =>
        [pair.value, ...(checked[y] === undefined ? [] : [checked[y]])].map((type) => this.#settleOf(type, false, { file, at: pair.site }, outcomes[y])),
      ),
    );
  }

  // The leaves of the pairs that fill a member the model reads whole: a member pair the member holds, or a site's own
  // value written as a literal's member, `{ ok: true, value }`. Unwrapping keeps no holder, so the leaves are marked here.
  *#modelReadLeavesOf(raw: readonly FlowPair[], leaves: readonly (readonly FlowPair[])[], scope: LinkScope): APIRequestGenerator<ReadonlySet<FlowPair>> {
    const { state } = this;
    const filled = yield* allOf(raw.map(({ site, whole }) => this.#literalSlotMembers(whole === true ? scope.siteNodes.get(site) : undefined)));
    const declared = yield* allOf(filled.map((symbols) => state.declarationsOf(symbols)));
    return new Set(leaves.flatMap((found, x) => (this.#modelRead([...(raw[x]?.holder ?? []), ...(declared[x] ?? []).flat()]) ? found : [])));
  }

  // The slot members a value handed on as a literal's member fills, `{ ok: true, value }`: the members of that name the
  // literal's contextual type declares.
  *#literalSlotMembers(node: Node | undefined): APIRequestGenerator<readonly NativeSymbol[]> {
    const property = node?.parent;
    if (
      property === undefined ||
      !(isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) ||
      !isObjectLiteralExpression(property.parent) ||
      !isIdentifier(property.name)
    ) {
      return [];
    }
    const { checker } = this.#state.world;
    const slot = yield* checker.getContextualType.gen(property.parent);
    return slot === undefined ? [] : yield* slotProperties(checker, slot, property.name.text);
  }

  // Whether a pair fills a member the model reads whole (MODEL_READS), by the member's declaring file and home.
  #modelRead(holder: readonly DeclKey[]): boolean {
    const { decls } = this.#state;
    return holder.some((key) => {
      const info = decls.get(key);
      // a model-read home is a top-level type, so the member's holder is the home itself
      const home = info === undefined || !isDeclKey(info.holder) ? undefined : decls.get(info.holder);
      return (
        info !== undefined &&
        home?.top === true &&
        MODEL_READS.some(({ file, home: name, member }) => info.file === file && info.name === member && home.name === name)
      );
    });
  }

  // One matched member pair: the slot's declarations flow from the value's; a slot with none leaves the value member read.
  #memberFlow(slots: readonly DeclKey[], values: readonly DeclKey[], scope: LinkScope, site: number): void {
    const { file } = scope;
    const checked = scope.checkSites.has(site);
    if (scope.narrowSites.has(site)) {
      // a narrowed member is the parameter's own: its reads are the parameter's, and it requires nothing of the caller
      for (const [slot, value] of slots.flatMap((each) => values.filter((other) => other !== each).map((other) => [each, other] as const))) {
        this.#check(slot, value);
      }
      return;
    }
    for (const slot of slots) {
      for (const value of values) {
        if (slot !== value) {
          this.#state.flow(slot, value);
        }
        if (slot !== value && checked) {
          this.#check(value, slot);
        }
      }
    }
    if (slots.length === 0) {
      this.#state.roleAll(values, "read", file, site);
    }
  }

  // A check fact once, however many files replay the member pair that makes it: a check carries no site.
  #check(checked: DeclKey, against: DeclKey): void {
    const seen = this.#checked.getOrInsertComputed(checked, () => new Set());
    if (!seen.has(against)) {
      seen.add(against);
      this.#state.checks.push([checked, against]);
    }
  }

  // The bindings of the mutable lists a file writes into through a method that adds elements (`into.push(row)`,
  // `ctx.rows.push(row)`, `this.rows.push(row)`).
  *#listWritesOf(sites: FileSites): APIRequestGenerator<void> {
    const { state } = this;
    const names = libraryNames(state.world);
    const receivers = sites.names.flatMap(({ node }) => {
      const access = node.parent;
      return isIdentifier(node) &&
        LIST_WRITES.has(node.text) &&
        isPropertyAccessExpression(access) &&
        access.name.pos === node.pos &&
        isCallExpression(access.parent) &&
        access.parent.expression.pos === access.pos &&
        names.declaredBy(node, PLATFORM)
        ? [access.expression]
        : [];
    });
    const types = yield* typesAtOf(state.world, receivers);
    const mutable = yield* allOf(types.map((type) => this.#mutableList(type)));
    const written = receivers.flatMap((receiver, at) => {
      if (mutable[at] !== true) {
        return [];
      }
      const name = isPropertyAccessExpression(receiver) ? receiver.name : receiver;
      return isIdentifier(name) ? [name] : [];
    });
    for (const decls of yield* state.declarationsOf(yield* symbolsAtOf(state.world, written))) {
      for (const decl of decls) {
        this.#writtenLists.add(decl);
      }
    }
  }

  // The member paths a file assigns through a parameter (`round.settle.reason = r`, `settle.outcome = o` after
  // `const { settle } = round`), keyed by the parameter's declaration.
  *#assignedThroughOf(sites: FileSites): APIRequestGenerator<void> {
    const { state } = this;
    const targets = sites.names.flatMap(({ node, roles }) => {
      const access = node.parent;
      if (!(roles.includes("write") && isPropertyAccessExpression(access) && access.name.pos === node.pos)) {
        return [];
      }
      const path: string[] = [];
      let at: Node = access;
      for (; isPropertyAccessExpression(at); at = at.expression) {
        path.unshift(at.name.text);
      }
      return isIdentifier(at) ? [{ node, root: at, path }] : [];
    });
    const slots = yield* state.declarationsOf(
      yield* symbolsAtOf(
        state.world,
        targets.map(({ node }) => node),
      ),
    );
    const roots = yield* allOf(targets.map(({ root }) => parameterRoot(state, root)));
    for (const [at, { path }] of targets.entries()) {
      const root = roots[at];
      if (root === undefined) {
        continue;
      }
      const assigned = this.#assignedPaths.get(root.parameter) ?? [];
      assigned.push({ path: [...root.prefix, ...path], slots: slots[at] ?? [] });
      this.#assignedPaths.set(root.parameter, assigned);
    }
  }

  // Each argument a file hands one of our functions, with the declaration of the parameter it lands in.
  *#parameterArgumentsOf(sites: FileSites): APIRequestGenerator<void> {
    const { state } = this;
    const handed = new Map<number, { readonly node: Expression; readonly call: CallExpression | NewExpression; readonly index: number }>();
    for (const { node, call, spread } of sites.handedWhole) {
      if (call !== undefined && !spread) {
        handed.set(node.pos, { node, call: call.node, index: call.index });
      }
    }
    for (const { value } of sites.flowSites) {
      const argument = callArgument(value);
      if (argument !== undefined) {
        handed.set(value.pos, { node: value, ...argument });
      }
    }
    const entries = [...handed.values()];
    const parameters = yield* allOf(entries.map(({ call, index }) => this.#parameterAt(call, index)));
    const values = yield* typesAtOf(
      state.world,
      entries.map(({ node }) => node),
    );
    for (const [at, parameter] of parameters.entries()) {
      const value = values[at];
      const entry = entries[at];
      if (parameter !== undefined && entry !== undefined) {
        state.parameterArgument(parameter, entry.node);
      }
      if (parameter !== undefined && value !== undefined) {
        this.#arguments.push({ parameter, value });
      }
    }
  }

  // The declaration of the parameter of one of our signatures an argument at `index` lands in.
  *#parameterAt(call: CallExpression | NewExpression, index: number): APIRequestGenerator<string | undefined> {
    const parameter = yield* parameterOf(this.#state, call, index);
    return parameter === undefined ? undefined : declarationKeys(parameter).join(",");
  }

  // Each argument's member at a path its parameter is assigned through flows back from the assigned member: the
  // callee wrote the object the caller handed in.
  #flowAssignedBack(): void {
    const { state } = this;
    const asks = this.#arguments.flatMap(({ parameter, value }) => (this.#assignedPaths.get(parameter) ?? []).map((assigned) => ({ value, assigned })));
    const members = state.batch(asks.map(({ value, assigned }) => memberAtPath(state, value, assigned.path)));
    const values = state.declarations(members);
    const back = new Set<string>();
    for (const [at, { assigned }] of asks.entries()) {
      for (const slot of assigned.slots) {
        for (const value of (values[at] ?? []).filter((key) => key !== slot && !back.has(`${slot}<${key}`))) {
          back.add(`${slot}<${value}`);
          state.flow(value, slot);
        }
      }
    }
    state.count("backward flows", back.size);
  }

  // A Drizzle row's members have no declaration: each such member stands for its table's column, so the slot member it
  // fills flows from the column, and a read of the slot reads the column.
  *#withRowColumnsOf(
    matched: readonly { readonly holder: Type; readonly value: NativeSymbol }[],
    valueDecls: readonly (readonly DeclKey[])[],
  ): APIRequestGenerator<readonly (readonly DeclKey[])[]> {
    const { state } = this;
    const rowMembers = matched.flatMap(({ holder, value }, y) =>
      (valueDecls[y]?.length ?? 0) === 0 && value.declarations.length === 0 ? [{ y, holder, value }] : [],
    );
    const columns = yield* allOf(rowMembers.map(({ holder, value }) => rowColumns(state.world, holder, value.name)));
    const declared = yield* allOf(columns.map((symbols) => state.declarationsOf(symbols)));
    const out = [...valueDecls];
    for (const [x, { y }] of rowMembers.entries()) {
      out[y] = (declared[x] ?? []).flat();
    }
    return out;
  }

  #isFresh(pair: FlowPair, claim: number, done: ReadonlySet<number>): boolean {
    const { slot, value } = pair;
    return slot.id !== value.id && !isPrimitive(slot) && !isPrimitive(value) && !done.has(claim);
  }

  // A claim key's id, the same for every file that claims it.
  #claimId(key: string): number {
    const known = this.#claimIds.get(key);
    if (known !== undefined) {
      return known;
    }
    const id = this.#claimIds.size;
    this.#claimIds.set(key, id);
    return id;
  }

  // A slot with a string index signature takes the value's members it does not name as entries. An index signature whose
  // value type holds members, as `Record<string, Copy>` does, types each entry: the entry's value pairs with that type,
  // returned for the next level. Any other entry is open: whoever reads the slot reads it by no name, so it escapes with
  // everything it holds, chased from the value at the pair's site.
  *#indexedEscapesOf(fresh: readonly FlowPair[], matches: readonly MemberMatch[], scope: LinkScope): APIRequestGenerator<readonly FlowPair[]> {
    const { state } = this;
    const { file } = scope;
    const open = fresh.flatMap((pair, x) => {
      const indexed = matches[x]?.indexed;
      return indexed === null || indexed === undefined ? [] : [{ pair, indexed }];
    });
    const escaping = open.flatMap(({ pair, indexed }) => (indexed.escaping === null ? [] : [{ pair, members: indexed.escaping }]));
    const outcomes = yield* this.#pairDestinationsOf(
      escaping.map(({ pair }) => pair),
      scope,
    );
    yield* this.#recordSinksOf(
      file,
      open.map(({ pair }) => pair),
    );
    for (const [z, { pair, members }] of escaping.entries()) {
      const { read, sends, crossed } = outcomes[z] ?? UNCLASSIFIED_OUTCOME;
      if (read) {
        state.roleAll(members, "read", file, pair.site);
      }
      for (const send of sends) {
        state.escapeAll(members, { file, at: pair.site }, send);
      }
      this.#cross(() => members, { file, at: pair.site }, crossed);
    }
    return open.flatMap(({ pair, indexed }) => indexed.entries.map((entry) => ({ ...entry, site: pair.site })));
  }

  // A string-indexed slot's entries by types alone: the entry pairs its index value types make, and the declarations an
  // open entry escapes with, or null when the slot types its entries or the value has no unnamed member of ours.
  *#indexedOf(slot: Type, value: Type, slotMembers: readonly NativeSymbol[]): APIRequestGenerator<MemberMatch["indexed"]> {
    const { state } = this;
    const { checker } = state.world;
    if ((yield* stringIndexedArms(checker, slot)).length === 0) {
      return null;
    }
    const named = new Set(slotMembers.map(({ name }) => name));
    const unnamed = (yield* state.membersOf(value)).filter(({ name }) => !named.has(name));
    const types = yield* allOf(unnamed.map((member) => state.world.typeOfSymbolOf(member)));
    const entryTypes = yield* indexValueTypes(state, slot);
    // a value that is a record itself, `Record<string, Entry>`, hands its own entries in: its index value type fills each
    const valueEntries = yield* ownIndexValues(checker, value);
    const entries = entryTypes.flatMap((entry) =>
      [...types, ...valueEntries].filter((each) => !isPrimitive(each)).map((each) => ({ slot: entry, value: each })),
    );
    const decls = (yield* state.declarationsOf(unnamed)).flat();
    if (decls.length === 0 || entryTypes.length > 0) {
      return { entries, escaping: null };
    }
    const held = yield* allOf(types.filter((type) => !isPrimitive(type)).map((type) => this.deepMembersOf(type, false)));
    return { entries, escaping: [...decls, ...held.flat()] };
  }

  /** Link the list element pairs back whose list something writes into, under their own files, until a pass finds
   *  none new; then flow each member a callee assigns through its parameter back into the argument member at that path. */
  settle(): void {
    this.#traceValues();
    for (let at = 0; at < this.#pushedInto.length; ) {
      const pushed = this.#pushedInto.slice(at).filter(({ holder }) => holder.some((decl) => this.#writtenLists.has(decl)));
      at = this.#pushedInto.length;
      this.#state.count("pushed element pairs", pushed.length);
      this.#providerReach();
      this.#state.batch(
        [...Map.groupBy(pushed, ({ file: from }) => from)].map(([file, pairs]) =>
          this.linkFileOf(
            pairs.map(({ slot, value, site }) => ({ slot, value, site })),
            file,
          ),
        ),
      );
    }
    this.#flowAssignedBack();
    this.#settleCrossings();
  }

  // A whole hand-off whose slot names members of ours its value's type lacks, or a list's whose element slot does: the
  // value's trace may still carry them, as an array literal's element type drops a member a subtype of another element
  // holds.
  #recordTraces(missing: readonly { readonly pair: FlowPair; readonly member: NativeSymbol }[], scope: LinkScope): void {
    const { file } = scope;
    if (!scope.walking) {
      return;
    }
    const ours = missing.filter(
      ({ pair, member }) => (pair.whole === true || pair.elements !== undefined) && member.declarations.some((handle) => this.#state.resolver.ours(handle)),
    );
    for (const [key, group] of Map.groupBy(ours, ({ pair }) => `${file}|${String(pair.site)}|${String(pair.slot.id)}`)) {
      const pair = group[0]?.pair;
      const node = pair === undefined ? undefined : scope.siteNodes.get(pair.site);
      const elements = pair?.elements ?? 0;
      if (pair === undefined || node === undefined || !isTraceable(node, elements) || this.#traced.has(key)) {
        continue;
      }
      this.#traced.add(key);
      this.#traceRequests.push({ node, slot: pair.slot, missing: [...new Set(group.map(({ member }) => member.name))], file, site: pair.site, elements });
    }
  }

  /** The origins of values traced back from a site outside the flow walk, such as a literal key read through a
   *  string-indexed type (keys.ts); asked once every call's arguments are known. */
  traceOrigins(requests: readonly TraceRequest[]): readonly (readonly Type[])[] {
    this.#state.count(TRACE_COUNTS.requests, requests.length);
    return this.#values.origins(requests);
  }

  // Each traced hand-off's origins fill its slot as the value itself would have, under the hand-off's file and site; a
  // trace that reaches no origin, or that a bound stopped, links nothing.
  #traceValues(): void {
    const requests = this.#traceRequests.splice(0);
    this.#state.count(TRACE_COUNTS.requests, requests.length);
    const origins = this.#values.origins(requests);
    const linked = requests.flatMap((request, at) => (origins[at] ?? []).map((value) => ({ request, value })));
    this.#providerReach();
    this.#state.batch(
      [...Map.groupBy(linked, ({ request }) => request.file)].map(([file, group]) =>
        this.linkOf(
          group.map(({ request, value }) => ({ slot: request.slot, value, site: request.site })),
          outsideScope(file, new Map(group.map(({ request }) => [request.site, request.node]))),
        ),
      ),
    );
  }

  *#memberPairsOf(fresh: readonly FlowPair[], scope: LinkScope): APIRequestGenerator<readonly FlowPair[]> {
    const { state } = this;
    const { file } = scope;
    const matches = yield* allOf(
      fresh.map(({ slot, value }) => sharedOf(this.#memberMatches, `${String(slot.id)}>${String(value.id)}`, () => this.#memberMatchOf({ slot, value }))),
    );
    const entries = yield* this.#indexedEscapesOf(fresh, matches, scope);
    const shadowedOf = (pair: FlowPair): ReadonlySet<string> => (pair.whole === true ? shadowedBySpread(scope.siteNodes.get(pair.site)) : NO_NAMES);
    const asks = fresh.flatMap((pair, x) => {
      const shadowed = shadowedOf(pair);
      return (matches[x]?.members ?? []).filter(({ member }) => !shadowed.has(member.name)).map((each) => ({ pair, ...each }));
    });
    const missing = fresh.flatMap((pair, x) => {
      const shadowed = shadowedOf(pair);
      return (matches[x]?.missing ?? []).filter((member) => !shadowed.has(member.name)).map((member) => ({ pair, member }));
    });
    this.#recordTraces(missing, scope);
    // an optional member of ours a library's or the platform's value lacks, written by the value where a subtype of its
    // type declares the member (stand-ins.ts `subtypeSupplies`)
    for (const { pair, supplied } of asks.filter(({ value }) => value === undefined)) {
      state.roleAll(supplied, "write", file, pair.site);
    }
    const matched = asks.filter(({ paired }) => paired);
    for (const { pair, slotDecls, valueDecls } of matched) {
      this.#memberFlow(slotDecls, valueDecls, scope, pair.site);
    }
    const doneMembers = claimsOf(this.#doneMembers, file);
    const deeper = matched.flatMap(({ pair, member, slotDecls, deeper: below }) => {
      if (below === null) {
        return [];
      }
      const key = this.#claimId(`${below.key}${siteMark(pair.site, scope)}`);
      if (doneMembers.has(key)) {
        return [];
      }
      doneMembers.add(key);
      const path = memberPath(pair, member.name);
      return below.pair === null ? [] : [{ ...below.pair, site: pair.site, holder: slotDecls, ...(path === undefined ? {} : { path }) }];
    });
    return [...entries, ...deeper];
  }

  // The object and function inherited member lookups, fetched once per run through the run's shared flight.
  *#inheritedMembersOf(): APIRequestGenerator<InheritedMembers> {
    return yield* sharedOf(this.#inheritedMembers, "Object+Function", () => this.#loadInheritedMembers());
  }

  *#loadInheritedMembers(): APIRequestGenerator<InheritedMembers> {
    const { world } = this.#state;
    const [object, fn] = yield* all(world.globalTypeOf("Object"), world.globalTypeOf("Function"));
    const [objects, functions] = yield* all(
      object === undefined ? answer<readonly NativeSymbol[]>([]) : world.propertiesOfTypeOf(object),
      fn === undefined ? answer<readonly NativeSymbol[]>([]) : world.propertiesOfTypeOf(fn),
    );
    return {
      object: new Map(objects.map((member) => [member.name, member] as const)),
      function: new Map(functions.map((member) => [member.name, member] as const)),
    };
  }

  // The value's member of each slot member's name: the value's listed properties looked up once, then the members every
  // object inherits from Object and every callable or constructable value inherits from Function; a named-property ask
  // remains only for a non-object value's apparent members.
  *#valueMembersOf(slotMembers: readonly NativeSymbol[], value: Type): APIRequestGenerator<readonly (NativeSymbol | undefined)[]> {
    const { state } = this;
    const listed = yield* state.world.propertiesOfTypeOf(value);
    const byName = new Map(listed.map((member) => [member.name, member] as const));
    const valueMembers: (NativeSymbol | undefined)[] = slotMembers.map((member) => byName.get(member.name));
    const unlisted = slotMembers.flatMap((member, at) => (valueMembers[at] === undefined ? [{ at, name: member.name }] : []));
    if (unlisted.length === 0) {
      return valueMembers;
    }
    if (hasFlag(value.flags, TypeFlags.Object)) {
      const inherited = yield* this.#inheritedMembersOf();
      const missing = unlisted.filter(({ at, name }) => {
        const member = inherited.object.get(name);
        if (member !== undefined) {
          valueMembers[at] = member;
          return false;
        }
        return true;
      });
      if (missing.length === 0) {
        return valueMembers;
      }
      const [calls, constructs] = yield* all(value.getCallSignatures.gen(), value.getConstructSignatures.gen());
      if (calls.length === 0 && constructs.length === 0) {
        return valueMembers;
      }
      for (const { at, name } of missing) {
        const member = inherited.function.get(name);
        if (member !== undefined) {
          valueMembers[at] = member;
        }
      }
      return valueMembers;
    }
    const named = yield* allOf(unlisted.map(({ name }) => state.world.propertyNamedOf(value, name)));
    for (const [x, { at }] of unlisted.entries()) {
      valueMembers[at] = named[x];
    }
    return valueMembers;
  }

  // One slot and value pair's members matched by types alone, which every file that reaches the pair reads: each slot
  // member with the value's member of its name and the declarations both flow between, the members a subtype of the
  // value writes where the value lacks one, and the member pair below each match.
  *#memberMatchOf({ slot, value }: TypePair): APIRequestGenerator<MemberMatch> {
    const { state } = this;
    this.#gauges.memberMatches += 1;
    const slotMembers = yield* state.membersOf(slot);
    const indexed = yield* this.#indexedOf(slot, value, slotMembers);
    const valueMembers = yield* this.#valueMembersOf(slotMembers, value);
    const lacking = isPrimitive(value) ? [] : slotMembers.filter((_, y) => valueMembers[y] === undefined);
    const supplies = yield* allOf(lacking.map((member) => subtypeSupplies(state, value, member)));
    const written = lacking.filter((_, at) => supplies[at] === true);
    const writtenKeys = new Map((yield* state.declarationsOf(written)).map((keys, at) => [written[at], keys]));
    const pairs = slotMembers.flatMap((member, y) => {
      const valueMember = valueMembers[y];
      return valueMember === undefined || valueMember.id === member.id ? [] : [{ slot: member, value: valueMember }];
    });
    // a Drizzle row slot's members declare nothing, as the row type remaps its table's columns: each stands for its
    // column, so a row handed to a row slot hands each column on and reads none (resolve.ts `rowHomesOf`)
    const declared = yield* state.declarationsOf(pairs.map((pair) => pair.slot));
    const tables = declared.some((decls) => decls.length === 0) ? yield* state.resolver.rowHomesOf(slot) : [];
    const slotDecls = declared.map((decls, y) => {
      const name = pairs[y]?.slot.name;
      return decls.length > 0 || name === undefined ? decls : tables.flatMap((table) => table.get(name) ?? []);
    });
    const valueDecls = yield* this.#withRowColumnsOf(
      pairs.map((pair) => ({ holder: value, value: pair.value })),
      yield* state.declarationsOf(pairs.map((pair) => pair.value)),
    );
    // a pair goes deeper when either member is declared in the tree: the walk follows the value's own members, a library
    // slot names its nested fields as it names its top ones (an SDK block's `source.data`), and a library value filling
    // our slot runs the library's code behind each of our function members, so their parameters pair with the library's.
    // A member a mapped type makes over literal keys (`Record<State, Entry>`, `Readonly` of it) declares nothing and
    // stands for the mapped type's template, so it goes deeper too, keyed by its symbol.
    const goesDeeper = pairs.map(
      (pair, y) =>
        pair.slot.declarations.length === 0 || pair.value.declarations.length === 0 || (valueDecls[y]?.length ?? 0) + (slotDecls[y]?.length ?? 0) > 0,
    );
    const below = pairs.filter((_, y) => goesDeeper[y] === true);
    const types = yield* allOf(below.flatMap((pair) => [state.world.typeOfSymbolOf(pair.slot), state.world.typeOfSymbolOf(pair.value)]));
    const deeperOf = new Map(
      below.map((pair, z) => {
        const [deepSlot, deepValue] = [types[2 * z], types[2 * z + 1]];
        const typed = deepSlot !== undefined && deepValue !== undefined && deepSlot.id !== deepValue.id && !isPrimitive(deepSlot);
        return [pair, { key: `${mappedMemberKey(pair.slot)}>${mappedMemberKey(pair.value)}`, pair: typed ? { slot: deepSlot, value: deepValue } : null }];
      }),
    );
    const byMember = new Map(pairs.map((pair, y) => [pair.slot, { pair, y }]));
    const members: MemberMatched[] = [];
    const missing: NativeSymbol[] = [];
    for (const [y, member] of slotMembers.entries()) {
      const found = byMember.get(member);
      if (found !== undefined) {
        members.push({
          member,
          value: found.pair.value,
          paired: true,
          slotDecls: slotDecls[found.y] ?? [],
          valueDecls: valueDecls[found.y] ?? [],
          supplied: [],
          deeper: deeperOf.get(found.pair) ?? null,
        });
        continue;
      }
      const supplied = writtenKeys.get(member) ?? [];
      if (supplied.length > 0) {
        members.push({ member, value: valueMembers[y], paired: false, slotDecls: [], valueDecls: [], supplied, deeper: null });
      }
      if (valueMembers[y] === undefined && member.declarations.some((handle) => state.resolver.ours(handle))) {
        missing.push(member);
      }
    }
    return { indexed, members, missing };
  }
}

// A member's identity for the deeper walk: its declarations, or its own symbol where a mapped type made it with none, so
// two such members of one pair (`off` and `on` of a `Record`) each go deeper.
const mappedMemberKey = (member: NativeSymbol): string =>
  member.declarations.length === 0 ? `symbol ${String(member.id)}` : declarationKeys(member).join(",");

// The member path of the pair a member of `pair` fills: one more step below a site's own value, or none once a step
// was no member pair.
function memberPath(pair: FlowPair, member: string): readonly string[] | undefined {
  if (pair.whole === true) {
    return [member];
  }
  return pair.path === undefined ? undefined : [...pair.path, member];
}

// The expression that holds a pair's value: the site's own, or the part its member path names through the object
// literals that spell it. A step the literal does not spell by a plain key names no part.
function heldPart(site: Node | undefined, pair: FlowPair): Node | undefined {
  if (pair.whole === true) {
    return site;
  }
  let at = site;
  for (const name of pair.path ?? [undefined]) {
    const literal = unwrap(at);
    const property =
      name === undefined || literal === undefined || !isObjectLiteralExpression(literal)
        ? undefined
        : literal.properties.find((each) => isPropertyAssignment(each) && isIdentifier(each.name) && each.name.text === name);
    at = property !== undefined && isPropertyAssignment(property) ? property.initializer : undefined;
  }
  return at;
}

// The parameter a member path's root name stands for, and the path from the parameter to it: the parameter itself, or a
// binding destructured from it (`const { settle } = round` gives `round` and `settle`).
function* parameterRoot(state: GraphState, root: Node): APIRequestGenerator<{ readonly parameter: string; readonly prefix: readonly string[] } | undefined> {
  const symbol = yield* state.world.checker.getSymbolAtLocation.gen(root);
  const [handle] = symbol?.declarations ?? [];
  const declaration = handle === undefined ? undefined : yield* handle.resolve.gen();
  if (symbol !== undefined && declaration !== undefined && isParameterDeclaration(declaration)) {
    return { parameter: declarationKeys(symbol).join(","), prefix: [] };
  }
  if (declaration === undefined || !isBindingElement(declaration) || declaration.dotDotDotToken !== undefined) {
    return undefined;
  }
  const key = keyText(declaration.propertyName ?? declaration.name);
  const holder = declaration.parent.parent;
  if (key === undefined || !isVariableDeclaration(holder) || holder.initializer === undefined || !isIdentifier(holder.initializer)) {
    return undefined;
  }
  const outer = yield* parameterRoot(state, holder.initializer);
  return outer === undefined ? undefined : { parameter: outer.parameter, prefix: [...outer.prefix, key] };
}

// The parameter of one of our signatures an argument at `index` lands in.
function* parameterOf(state: GraphState, call: CallExpression | NewExpression, index: number): APIRequestGenerator<NativeSymbol | undefined> {
  const signature = yield* state.world.checker.getResolvedSignature.gen(call);
  if (signature.declaration === undefined || !state.resolver.ours(signature.declaration)) {
    return undefined;
  }
  return (yield* ((yield* signature.getTarget.gen()) ?? signature).getParameters.gen())[index];
}

// A value a trace can lead back from: a literal or a function is its own origin, though an array literal's elements are
// not, so a trace of its elements leads back from it.
const isTraceable = (node: Node, elements: number): node is Expression =>
  !(
    isObjectLiteralExpression(node) ||
    (isArrayLiteralExpression(node) && elements === 0) ||
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isLiteralExpression(node)
  );

// The steps that keep the value itself, so the binding that holds it still holds what they reach.
const KEEPS_VALUE: ReadonlySet<StepKind> = new Set<StepKind>(["root", "arm"]);
const heldBy = (step: StepKind, holder: readonly DeclKey[] | undefined): readonly DeclKey[] | undefined => (KEEPS_VALUE.has(step) ? holder : undefined);

// The slot and value call signatures that pair: an overloaded value fills a slot with as many signatures overload by
// overload, as `createImportStandaloneLorebooks` fills its two-signature port; a value with one signature fills each
// slot signature; any other pair of lists pairs their first signatures.
function signaturePairs(slot: readonly Signature[], value: readonly Signature[]): readonly (readonly [Signature, Signature])[] {
  const [first] = value;
  if (first === undefined || slot.length === 0) {
    return [];
  }
  if (slot.length === value.length) {
    return slot.flatMap((signature, at) => {
      const own = value[at];
      return own === undefined ? [] : [[signature, own] as const];
    });
  }
  return value.length === 1 ? slot.map((signature) => [signature, first] as const) : [[slot[0] ?? first, first] as const];
}

// A leaf pair, marked by how many lists down from the site's own value its value sits, when it is part of that value.
const ownPair = (pair: TypePair, site: number, depth: number | undefined): FlowPair =>
  depth === undefined || depth === 0 ? { ...pair, site, whole: depth === 0 } : { ...pair, site, whole: false, elements: depth };

// The member path of a pair that is a part of its site's value, or null for the site's own value or an unnamed part.
const partOf = (whole: boolean | undefined, path: readonly string[] | undefined): readonly string[] | null => (whole === true ? null : (path ?? null));

// Whether the walk tracks which of its types are still the pair's value: the site's own, or a named part of it.
const tracksOwn = (whole: boolean | undefined, part: readonly string[] | null): boolean => whole === true || part !== null;

// A leaf pair: of the site's own value, or of the part a member path names, still that part only where no list or
// member step came between.
function leafPair(pair: TypePair, site: number, depth: number | undefined, part: readonly string[] | null): FlowPair {
  if (part === null) {
    return ownPair(pair, site, depth);
  }
  return depth === 0 ? { ...pair, site, whole: false, path: part } : { ...pair, site, whole: false };
}

// An arm of the site's own value is still that value, narrowed, so a step that keeps the value keeps it the site's own;
// a list element step reaches its elements, one list deeper.
function keepOwn(own: Map<number, number>, value: Type, steps: readonly Step[]): void {
  const depth = own.get(value.id);
  if (depth === undefined) {
    return;
  }
  for (const step of steps) {
    if (KEEPS_VALUE.has(step.at.kind)) {
      own.set(step.value.id, depth);
    } else if (step.at.kind === "element" && !own.has(step.value.id)) {
      own.set(step.value.id, depth + 1);
    }
  }
}

// The call a value is a direct argument of, and its index.
function callArgument(value: Expression): { readonly call: CallExpression | NewExpression; readonly index: number } | undefined {
  const call = value.parent;
  if (!(isCallExpression(call) || isNewExpression(call))) {
    return undefined;
  }
  const index = (call.arguments ?? []).findIndex((argument) => argument.pos === value.pos);
  return index < 0 ? undefined : { call, index };
}

// The member of a value at a property path, through null and undefined.
function* memberAtPath(state: GraphState, value: Type, path: readonly string[]): APIRequestGenerator<NativeSymbol | undefined> {
  const { checker } = state.world;
  let at: Type | undefined = value;
  let member: NativeSymbol | undefined;
  for (const name of path) {
    member = at === undefined ? undefined : yield* propertyNamed(checker, yield* checker.getNonNullableType.gen(at), name);
    at = member === undefined ? undefined : yield* checker.getTypeOfSymbol.gen(member);
  }
  return member;
}

// Whether a signature's parameter at `index` is typed by a type parameter the signature declares itself, so the call infers it.
function* ownTypeParameter(state: GraphState, signature: Signature, index: number): APIRequestGenerator<boolean> {
  return yield* ownedTypeParameter(signature, declaredParameterType(state, signature, index));
}

// Whether a declared type is a type parameter the signature declares itself, or a union of them (`V | W`).
function* ownedTypeParameter(signature: Signature, declaredType: APIRequestGenerator<Type | undefined>): APIRequestGenerator<boolean> {
  const target = (yield* signature.getTarget.gen()) ?? signature;
  const declared = yield* declaredType;
  const arms = declared === undefined ? null : yield* typeParameterArms(declared);
  return arms?.every(({ id }) => (target.typeParameters ?? []).includes(id)) === true;
}

/** A value a literal argument holds: the call, the argument's index and the property names down to the value. */
interface HeldInArgument {
  readonly call: CallExpression | NewExpression;
  readonly index: number;
  readonly path: readonly string[];
}

// The call argument a value sits in, through the object literals that hold it as a property's value.
function argumentHolding(value: Expression): HeldInArgument | undefined {
  const path: string[] = [];
  let at: Node = value;
  while (isPropertyAssignment(at.parent) && isObjectLiteralExpression(at.parent.parent)) {
    const name = keyText(at.parent.name);
    if (name === undefined) {
      return undefined;
    }
    path.unshift(name);
    at = at.parent.parent;
  }
  const call = at.parent;
  if (path.length === 0 || !(isCallExpression(call) || isNewExpression(call))) {
    return undefined;
  }
  const index = (call.arguments ?? []).findIndex((argument) => argument.pos === at.pos);
  return index < 0 ? undefined : { call, index, path };
}

// The type a signature's declaration gives a property inside its parameter, before instantiation: the first type
// parameter on the way down, since everything below it is the argument's own inferred type.
function* declaredPropertyType(state: GraphState, signature: Signature, { index, path }: HeldInArgument): APIRequestGenerator<Type | undefined> {
  const { checker } = state.world;
  let at = yield* declaredParameterType(state, signature, index);
  for (const name of path) {
    if (at === undefined || (yield* typeParameterArms(at)) !== null) {
      return at;
    }
    const property = yield* propertyNamed(checker, yield* checker.getNonNullableType.gen(at), name);
    at = property === undefined ? undefined : yield* withoutNullish(checker, yield* checker.getTypeOfSymbol.gen(property));
  }
  return at;
}

// A type's arms besides `null` and `undefined` when every one is a type parameter, else null. An intersection arm
// counts by its type parameter members: the call infers them from the value (`variants?: V & Record<…>`), and the rest
// of the intersection only checks it.
function* typeParameterArms(type: Type): APIRequestGenerator<readonly Type[] | null> {
  const arms = (yield* constituents(type)).filter((arm) => !(hasFlag(arm.flags, TypeFlags.Undefined) || hasFlag(arm.flags, TypeFlags.Null)));
  const parameters: Type[] = [];
  for (const arm of arms) {
    const members = arm.isIntersectionType() ? (yield* arm.getTypes.gen()).filter((member) => member.isTypeParameter()) : [arm];
    if (members.length === 0 || !members.every((member) => member.isTypeParameter())) {
      return null;
    }
    parameters.push(...members);
  }
  return parameters.length > 0 ? parameters : null;
}

// A declared type without its `null` and `undefined` arms. A type typed only by unconstrained type parameters is kept
// as it is, where the checker's non-nullable form (`V & {}`) would no longer read as a type parameter.
function* withoutNullish(checker: Checker, type: Type): APIRequestGenerator<Type> {
  const arms = yield* typeParameterArms(type);
  if (arms === null) {
    return yield* checker.getNonNullableType.gen(type);
  }
  const [only] = arms;
  return arms.length === 1 && only !== undefined ? only : type;
}

// The type a signature's declaration gives its parameter at `index`, before instantiation.
function* declaredParameterType(state: GraphState, signature: Signature, index: number): APIRequestGenerator<Type | undefined> {
  const target = (yield* signature.getTarget.gen()) ?? signature;
  const parameter = (yield* target.getParameters.gen())[index];
  return parameter === undefined ? undefined : yield* state.world.checker.getTypeOfSymbol.gen(parameter);
}

const calleeName = (call: Node | undefined): Node | undefined => {
  if (call === undefined || !isCallExpression(call)) {
    return undefined;
  }
  return isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression;
};

/** Whether a declaration sits inside our own `declare global` block. */
export function insideGlobalScope(node: Node | undefined): boolean {
  for (let up = node?.parent; up !== undefined; up = up.parent) {
    if (isModuleDeclaration(up) && "text" in up.name && up.name.text === GLOBAL_SCOPE) {
      return true;
    }
  }
  return false;
}
