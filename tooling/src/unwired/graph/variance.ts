// The variance of a generic's type parameters, read from its declaration by a polarity walk: the native checker
// computes variance internally and exposes none. The walk measures where a value of the parameter moves, not
// assignability. A use in the parameter of a function type, a call signature, a construct signature or a set accessor
// flips the polarity: a value goes in there (`mutationFn: (vars: V) => …`). A return, a property, an index signature, a
// conditional's branches, a mapped type's template and any other position keep it. A type argument handed to another
// generic takes that generic's variance for its position, so an alias such as `MutationFunction<TData, TVariables> =
// (variables: TVariables) => …` is followed. An explicit `in` or `out` modifier wins over the walk.
//
// - A method's or a constructor's parameter takes a value in, as a function-typed member's does (`mutationFn?(vars: V)`,
//   `set(key: K, value: V): this`), unless the method answers with a value computed from it: a primitive result other
//   than `void` (`includes(x: T): boolean`, `indexOf`, `has`) or a result naming one of the generic's own type
//   parameters (`reduce(…, initialValue: T): T`, `concat`). Those compare or pass the value through the call, and
//   counting them would make every library collection pair both ways. A tree generic's method whose body stores a
//   parameter in the instance (`this.#items.push(value); return this.#items.length;`, `this.last = value`) keeps it
//   whatever it answers; a body that only compares (`this.#items.includes(value)`) still does not.
// - A method keeps its value in the instance it is called on. A generic that holds such an instance in a member or a
//   return (`ReadonlySet<T>.difference(): Set<T>` hands back a fresh set) receives nothing from it, so a generic a
//   type argument is handed to lends only the variance its function-typed positions give. Where the flow walk pairs
//   two instances of the held generic itself (`Map<string, Leaf>` handed as `Map<string, Wide>`), its methods count.
// - Positions that move no value count for nothing: a conditional's check and extends types, a mapped type's key
//   constraint and name type, and a `keyof` operand. A parameter only they use is `none`, which pairs forward, so none
//   drops a pairing.
// - The walk is keyed by the declaring symbol. A generic reached again while its own walk runs on the same stack (a
//   tree node holding `Node<T>[]`, two mutually recursive aliases) answers the polarity seen so far, its declared
//   modifiers applied, so every walk ends. Another walk running beside it never reads that partial answer, and a
//   generic whose answer rode on one is not kept: asked again outside that cycle, it answers as it does on its own.
// - A type reference names the generic's parameter by the symbol it resolves to, never by its text: a signature that
//   declares its own `T` (`map<T>(fn: (x: T) => T)`) uses another type.
// - A parameter the declaration never uses is `none`.
import type { MethodDeclaration, Node, TypeParameterDeclaration } from "@typescript/native/ast";
import {
  isBinaryExpression,
  isCallExpression,
  isCallSignatureDeclaration,
  isClassDeclaration,
  isConditionalTypeNode,
  isConstructorDeclaration,
  isConstructorTypeNode,
  isConstructSignatureDeclaration,
  isElementAccessExpression,
  isFunctionTypeNode,
  isIdentifier,
  isInterfaceDeclaration,
  isMappedTypeNode,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isPropertyAccessExpression,
  isQualifiedName,
  isSetAccessorDeclaration,
  isTypeAliasDeclaration,
  isTypeOperatorNode,
  isTypeReferenceNode,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import { childrenOf, declarationKeys, resolvedSymbol, walkNodes } from "../native.ts";
import type { LibraryNames } from "./library-names.ts";
import { libraryNames, PLATFORM, STORING_METHODS } from "./library-names.ts";
import type { GraphState } from "./state.ts";

const VARIANCES = ["none", "out", "in", "both"] as const;
/** How a type argument's value moves through the generic: `out` as the instance's value does, `in` against it,
 *  `both` either way, `none` not at all. */
export type Variance = (typeof VARIANCES)[number];

type Polarity = 1 | -1;

// A generic whose walk is running: its variances so far and the modifiers its declaration fixes.
interface Running {
  readonly result: readonly Variance[];
  readonly fixed: readonly (Variance | null)[];
}

// What one walk records into: the parameters by their declaration and the names they go by, their variances so far,
// the generics running on its stack, and whether the generic's own methods count (they do not for a generic a type
// argument is handed to).
interface Walk {
  readonly parameters: ReadonlyMap<string, number>;
  readonly names: ReadonlySet<string>;
  readonly result: Variance[];
  readonly stack: ReadonlyMap<string, Running>;
  readonly methods: boolean;
  /** The generics running on the stack whose partial answers the walk read. */
  readonly partials: Set<string>;
}

// The cache mark of a walk whose methods count for nothing.
const HELD_MARK = "!held";

const settle = ({ result, fixed }: Running): readonly Variance[] => result.map((variance, at) => fixed[at] ?? variance);

const flip = (polarity: Polarity): Polarity => (polarity === 1 ? -1 : 1);

// A use at `polarity` added to what a parameter already has.
function joined(variance: Variance, polarity: Polarity): Variance {
  const used: Variance = polarity === 1 ? "out" : "in";
  return variance === "none" || variance === used ? used : "both";
}

// A parameter's declared modifier, or null when the declaration leaves variance to the walk.
function declared(parameter: TypeParameterDeclaration): Variance | null {
  const kinds = new Set((parameter.modifiers ?? []).map(({ kind }) => kind));
  const [input, output] = [kinds.has(SyntaxKind.InKeyword), kinds.has(SyntaxKind.OutKeyword)];
  if (input && output) {
    return "both";
  }
  if (input) {
    return "in";
  }
  return output ? "out" : null;
}

// A declaration whose members or body take its parameters: an interface, a type alias or a class.
const isGenericDeclaration = (node: Node): boolean => isInterfaceDeclaration(node) || isTypeAliasDeclaration(node) || isClassDeclaration(node);

// A signature a value is handed into through its parameters, against the polarity of its return.
const isSignature = (node: Node): boolean =>
  isFunctionTypeNode(node) ||
  isConstructorTypeNode(node) ||
  isCallSignatureDeclaration(node) ||
  isConstructSignatureDeclaration(node) ||
  isSetAccessorDeclaration(node);

// A member whose parameters a call hands in: a method or a constructor.
const isMemberSignature = (node: Node): boolean => isMethodSignatureDeclaration(node) || isMethodDeclaration(node) || isConstructorDeclaration(node);

// The results a method computes from what it takes rather than keeping it: a comparison, a position, a count, a text.
const COMPUTED_RESULTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BooleanKeyword,
  SyntaxKind.NumberKeyword,
  SyntaxKind.StringKeyword,
  SyntaxKind.BigIntKeyword,
  SyntaxKind.SymbolKeyword,
]);

// A node the walk reads next, with the polarity its values move at.
type Step = readonly [Node, Polarity];

/** The variances of each generic's type parameters, walked once per declaring symbol. */
export class Variances {
  readonly #state: GraphState;
  readonly #done = new Map<string, readonly Variance[]>();

  constructor(state: GraphState) {
    this.#state = state;
  }

  /** Each type parameter's variance, in declaration order; empty for a symbol no generic declaration of which is found. */
  *of(symbol: NativeSymbol): APIRequestGenerator<readonly Variance[]> {
    return yield* this.#of(symbol, new Map(), true, new Set());
  }

  // A generic already on `stack` is a cycle of this walk, answered with what it has seen so far; `partials` takes its
  // key, so every walk between it and the asker knows its answer rode on a partial one.
  *#of(symbol: NativeSymbol, stack: ReadonlyMap<string, Running>, methods: boolean, partials: Set<string>): APIRequestGenerator<readonly Variance[]> {
    const key = `${declarationKeys(symbol).join(",")}${methods ? "" : HELD_MARK}`;
    const known = this.#done.get(key);
    if (known !== undefined) {
      return known;
    }
    const running = stack.get(key);
    if (running !== undefined) {
      partials.add(key);
      return settle(running);
    }
    const declarations: Node[] = [];
    for (const handle of symbol.declarations) {
      const node = yield* handle.resolve.gen();
      if (node !== undefined && isGenericDeclaration(node)) {
        declarations.push(node);
      }
    }
    const parameters = declarations.map(typeParametersOf).find((list) => list.length > 0) ?? [];
    const fixed = parameters.map(declared);
    const result: Variance[] = parameters.map(() => "none");
    // each declaration of a merged generic declares its own parameter symbols, at the same positions
    const own = declarations.flatMap((node) => typeParametersOf(node).map((parameter, at) => ({ parameter, at })));
    const keys: [string, number][] = [];
    for (const { parameter, at } of own) {
      keys.push([yield* this.#keyOf(parameter.name), at]);
    }
    const walk: Walk = {
      parameters: new Map(keys),
      names: new Set(own.map(({ parameter }) => parameter.name.text)),
      result,
      stack: new Map([...stack, [key, { result, fixed }]]),
      methods,
      partials: new Set(),
    };
    for (const node of declarations) {
      for (const child of childrenOf(node)) {
        yield* this.#walk(child, 1, walk);
      }
    }
    const settled = settle({ result, fixed });
    // its own partial answer closes its own cycle; an asker's still running means this answer holds only in that walk
    walk.partials.delete(key);
    if (walk.partials.size === 0) {
      this.#done.set(key, settled);
    }
    for (const below of walk.partials) {
      partials.add(below);
    }
    return settled;
  }

  // The walk over one node's tree, on an explicit stack in tree order: a generic class's method body can nest deeper
  // than the call stack.
  *#walk(node: Node | undefined, polarity: Polarity, walk: Walk): APIRequestGenerator<void> {
    const stack: Step[] = node === undefined ? [] : [[node, polarity]];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      stack.push(...(yield* this.#stepOf(at[0], at[1], walk)).toReversed());
    }
  }

  // One node's own mark on the walk, and the nodes below it the walk reads next.
  *#stepOf(node: Node, polarity: Polarity, walk: Walk): APIRequestGenerator<readonly Step[]> {
    if (isTypeReferenceNode(node)) {
      const at = yield* this.#parameterAt(node, walk);
      if (at !== undefined) {
        walk.result[at] = joined(walk.result[at] ?? "none", polarity);
        return [];
      }
      return yield* this.#arguments(node, polarity, walk);
    }
    if (isSignature(node) || isMemberSignature(node)) {
      return yield* this.#signature(node, polarity, walk);
    }
    if (isConditionalTypeNode(node)) {
      return [
        [node.trueType, polarity],
        [node.falseType, polarity],
      ];
    }
    if (isMappedTypeNode(node)) {
      return node.type === undefined ? [] : [[node.type, polarity]];
    }
    // a keyof takes no value; a declaration's own type parameters shadow nothing the walk reads, and their constraints
    // take no value
    if ((isTypeOperatorNode(node) && node.operator === SyntaxKind.KeyOfKeyword) || node.kind === SyntaxKind.TypeParameter) {
      return [];
    }
    return childrenOf(node).map((child) => [child, polarity] as const);
  }

  // A signature's parameters take values against its polarity, and a method's only when it keeps them; its return and
  // its other parts keep the polarity.
  *#signature(node: Node, polarity: Polarity, walk: Walk): APIRequestGenerator<readonly Step[]> {
    const takes = !isMemberSignature(node) || (walk.methods && (yield* this.#keepsWhatItTakes(node, walk)));
    return childrenOf(node).flatMap((child): Step[] => {
      if (child.kind !== SyntaxKind.Parameter) {
        return [[child, polarity]];
      }
      return takes ? [[child, flip(polarity)]] : [];
    });
  }

  // The walked generic's parameter a type reference names, by the symbol it resolves to: a signature's own type
  // parameter of the same name (`map<T>(fn: (x: T) => T)`) is another type.
  *#parameterAt(node: Node & { readonly typeName: Node }, walk: Walk): APIRequestGenerator<number | undefined> {
    return isIdentifier(node.typeName) && walk.names.has(node.typeName.text) ? walk.parameters.get(yield* this.#keyOf(node.typeName)) : undefined;
  }

  *#keyOf(name: Node): APIRequestGenerator<string> {
    const symbol = yield* this.#state.world.checker.getSymbolAtLocation.gen(name);
    return symbol === undefined ? "" : declarationKeys(symbol).join(",");
  }

  // Whether a method or constructor keeps the values its parameters take: a constructor and a method with no declared
  // result do, and so does any method whose result is neither computed nor handed back (the module header holds why).
  *#keepsWhatItTakes(node: Node, walk: Walk): APIRequestGenerator<boolean> {
    const result = isMethodSignatureDeclaration(node) || isMethodDeclaration(node) ? node.type : undefined;
    return (
      result === undefined ||
      !(COMPUTED_RESULTS.has(result.kind) || (yield* this.#namesParameter(result, walk))) ||
      (isMethodDeclaration(node) && storesParameter(node, libraryNames(this.#state.world)))
    );
  }

  // Whether a type node names one of the walked generic's own type parameters anywhere inside it, tree order first.
  *#namesParameter(node: Node, walk: Walk): APIRequestGenerator<boolean> {
    const stack = [node];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      if (isTypeReferenceNode(at) && (yield* this.#parameterAt(at, walk)) !== undefined) {
        return true;
      }
      stack.push(...childrenOf(at).toReversed());
    }
    return false;
  }

  // A type argument handed to another generic moves as that generic's parameter at its position does.
  *#arguments(
    node: Node & { readonly typeName: Node; readonly typeArguments?: readonly Node[] | undefined },
    polarity: Polarity,
    walk: Walk,
  ): APIRequestGenerator<readonly Step[]> {
    const typeArguments = node.typeArguments ?? [];
    if (typeArguments.length === 0) {
      return [];
    }
    const name = isQualifiedName(node.typeName) ? node.typeName.right : node.typeName;
    const symbol = yield* resolvedSymbol(this.#state.world, name);
    const variances = symbol === undefined ? [] : yield* this.#of(symbol, walk.stack, false, walk.partials);
    return typeArguments.flatMap((argument, at): Step[] => {
      // a position the referenced generic does not use, or one it is still walking, moves forward
      const variance = variances[at] ?? "none";
      return [
        ...(variance === "in" ? [] : [[argument, polarity] as const]),
        ...(variance === "in" || variance === "both" ? [[argument, flip(polarity)] as const] : []),
      ];
    });
  }
}

// Whether an expression is the instance or a member reached from it (`this`, `this.#items`, `this.byKey[k]`).
function onInstance(node: Node): boolean {
  let at = node;
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    at = at.expression;
  }
  return at.kind === SyntaxKind.ThisKeyword;
}

// Whether a method's body stores one of its parameters in the instance: assigns it to a member reached from `this`, or
// hands it to a platform list's, map's or set's storing call on one (library-names.ts STORING_METHODS).
function storesParameter(method: MethodDeclaration, libraries: LibraryNames): boolean {
  const names = new Set(method.parameters.flatMap(({ name }) => (isIdentifier(name) ? [name.text] : [])));
  const isParameter = (node: Node | undefined): boolean => node !== undefined && isIdentifier(node) && names.has(node.text);
  const stores = (node: Node): boolean =>
    (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken && onInstance(node.left) && isParameter(node.right)) ||
    (isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      STORING_METHODS.has(node.expression.name.text) &&
      libraries.declaredBy(node.expression.name, PLATFORM) &&
      onInstance(node.expression.expression) &&
      node.arguments.some(isParameter));
  let found = false;
  // once a node stores one, every later node is entered and left unwalked, as the recursion's `some` stopped
  walkNodes(method.body === undefined ? [] : [method.body], (node) => {
    found ||= stores(node);
    return !found;
  });
  return found;
}

function typeParametersOf(node: Node): readonly TypeParameterDeclaration[] {
  return isInterfaceDeclaration(node) || isTypeAliasDeclaration(node) || isClassDeclaration(node) ? [...(node.typeParameters ?? [])] : [];
}
