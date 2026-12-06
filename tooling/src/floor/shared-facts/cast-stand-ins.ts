// The rulings `orb/no-unsafe-cast` and the unwired scanner share about an asserted value: when its type holds nothing
// the checker can use (opaque), and when the platform or a library supplies it (a stand-in), so the cast names the
// supplier's declaration and is not blind.
// The rule reads TypeScript 6's AST and checker and the scanner reads TypeScript 7's, which number `SyntaxKind`
// differently and answer type queries synchronously or through request generators. Each reader therefore passes its own
// syntax tests and type queries; the decisions live here once. The module loads no compiler, so the TypeScript 7.1
// graph reads it without the TypeScript 6 compiler the rule runs on (D357).

/** A node as both ASTs shape it; `N` is the reader's own node type. */
export interface CastNode<N> {
  readonly kind: number;
  readonly parent: N;
}

interface Named {
  readonly text: string;
}

interface ParameterShape<N> {
  readonly name: N;
  readonly type?: N | undefined;
}

interface FunctionShape<N> {
  readonly parameters: readonly ParameterShape<N>[];
  readonly type?: N | undefined;
}

/** The syntax tests a reader builds once from its own TypeScript module's guards and kinds. */
export interface CastSyntax<N extends CastNode<N>> {
  readonly thisKeyword: number;
  readonly unknownKeyword: number;
  readonly isIdentifier: (node: N) => node is N & Named;
  readonly isSourceFile: (node: N) => boolean;
  readonly isArrowFunction: (node: N) => boolean;
  readonly isFunctionExpression: (node: N) => boolean;
  readonly isReturnStatement: (node: N) => boolean;
  readonly isFunctionLikeDeclaration: (node: N) => node is N & FunctionShape<N>;
  readonly isFunctionTypeNode: (node: N) => node is N & FunctionShape<N>;
  readonly isCallExpression: (node: N) => node is N & { readonly expression: N; readonly arguments: readonly N[] };
  readonly isPropertyAccessExpression: (node: N) => node is N & { readonly expression: N; readonly name: Named };
  /** Parentheses and type assertions, which pass their operand on unchanged. */
  readonly isWrapper: (node: N) => node is N & { readonly expression: N };
}

/** The global objects a page script reads its own globals off. */
export const GLOBAL_OBJECTS = ["window", "globalThis", "self"] as const;
export const GLOBAL_OBJECT_NAMES: ReadonlySet<string> = new Set(GLOBAL_OBJECTS);
/** The platform's reflection namespace and its member read, `Reflect.get(globalThis, "MutationObserver")`. */
export const REFLECT = "Reflect";
export const REFLECT_GET = "get";
const THIS = "this";

// A value through its parentheses and assertions.
function unasserted<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N): N {
  let at = node;
  while (syntax.isWrapper(at)) {
    at = at.expression;
  }
  return at;
}

/** Whether a value is the platform's global object itself, `globalThis`, `window` or `self`. `platform` answers whether
 *  the platform's library declares an identifier, so a binding of ours under the same name is not it. */
export function platformGlobal<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N, platform: (identifier: N) => boolean): boolean {
  const at = unasserted(syntax, node);
  return syntax.isIdentifier(at) && GLOBAL_OBJECT_NAMES.has(at.text) && platform(at);
}

// Whether a value is the platform's own: its global object, or a member `Reflect.get` reads off it.
function platformSupplied<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N, platform: (identifier: N) => boolean): boolean {
  const at = unasserted(syntax, node);
  if (syntax.isIdentifier(at)) {
    return platformGlobal(syntax, at, platform);
  }
  if (!(syntax.isCallExpression(at) && syntax.isPropertyAccessExpression(at.expression))) {
    return false;
  }
  const { expression: reflect, name } = at.expression;
  const [target] = at.arguments;
  return (
    name.text === REFLECT_GET &&
    syntax.isIdentifier(reflect) &&
    reflect.text === REFLECT &&
    platform(reflect) &&
    target !== undefined &&
    platformSupplied(syntax, target, platform)
  );
}

// A function that binds `this`: any but an arrow.
const binds = <N extends CastNode<N>>(syntax: CastSyntax<N>, node: N): boolean => syntax.isFunctionLikeDeclaration(node) && !syntax.isArrowFunction(node);

// The nearest function that binds `this` at or above a node, past arrows.
function thisOwner<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N): N {
  let owner = node;
  while (!(syntax.isSourceFile(owner) || binds(syntax, owner))) {
    owner = owner.parent;
  }
  return owner;
}

// Whether a function types its `this` `unknown`: a caller outside the tree binds it.
function thisFromOutside<N extends CastNode<N>>(syntax: CastSyntax<N>, owner: N): boolean {
  const [first] = syntax.isFunctionLikeDeclaration(owner) ? owner.parameters : [];
  return first !== undefined && syntax.isIdentifier(first.name) && first.name.text === THIS && first.type?.kind === syntax.unknownKeyword;
}

// Whether a value is `this` in a function that types it `unknown`: a caller outside the tree binds it, as unified binds
// a remark plugin's processor. The nearest function that binds `this`, past arrows, declares it.
function outsideThis<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N): boolean {
  const at = unasserted(syntax, node);
  return at.kind === syntax.thisKeyword && thisFromOutside(syntax, thisOwner(syntax, at.parent));
}

const declaresParameter = <N extends CastNode<N>>(syntax: CastSyntax<N>, node: N, name: string): boolean =>
  syntax.isFunctionLikeDeclaration(node) && node.parameters.some((parameter) => syntax.isIdentifier(parameter.name) && parameter.name.text === name);

// Whether a value is an `unknown` parameter of a closure a function returns whose `this` an outside caller binds
// (`outsideThis`): the library that calls the plugin calls the transformer it returns, as unified calls a remark
// plugin's transformer with its tree. The parameter is `unknown` by its own annotation or the plugin's declared return.
function outsideTree<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N): boolean {
  const at = unasserted(syntax, node);
  if (!syntax.isIdentifier(at)) {
    return false;
  }
  let closure = at.parent;
  while (!(syntax.isSourceFile(closure) || declaresParameter(syntax, closure, at.text))) {
    closure = closure.parent;
  }
  if (!(syntax.isFunctionLikeDeclaration(closure) && (syntax.isArrowFunction(closure) || syntax.isFunctionExpression(closure)))) {
    return false;
  }
  const returned = closure.parent;
  if (!syntax.isReturnStatement(returned)) {
    return false;
  }
  const factory = thisOwner(syntax, returned.parent);
  const index = closure.parameters.findIndex((parameter) => syntax.isIdentifier(parameter.name) && parameter.name.text === at.text);
  const declaredReturn = syntax.isFunctionLikeDeclaration(factory) ? factory.type : undefined;
  const declared =
    closure.parameters[index]?.type ??
    (declaredReturn !== undefined && syntax.isFunctionTypeNode(declaredReturn) ? declaredReturn.parameters[index]?.type : undefined);
  return declared?.kind === syntax.unknownKeyword && thisFromOutside(syntax, factory);
}

/** Whether the platform or a library outside the tree supplies an asserted value, so the assertion names that
 *  supplier's object and is not blind. */
export function isStandIn<N extends CastNode<N>>(syntax: CastSyntax<N>, node: N, platform: (identifier: N) => boolean): boolean {
  return platformSupplied(syntax, node, platform) || outsideThis(syntax, node) || outsideTree(syntax, node);
}

/** The type queries a reader answers for {@link opaqueArm}: synchronously wrapped in a generator that yields nothing, or
 *  through the scanner's request generators. */
export interface OpaquePort<T, Y, R> {
  /** `any`, `unknown` or the `object` keyword. */
  readonly flaggedOpaque: (type: T) => boolean;
  readonly primitive: (type: T) => boolean;
  readonly typeParameter: (type: T) => boolean;
  readonly intersection: (type: T) => boolean;
  readonly shape: (type: T) => Generator<Y, { readonly members: number; readonly calls: number; readonly constructs: number }, R>;
  /** The value type of each index signature the type declares, string and number. */
  readonly indexValues: (type: T) => Generator<Y, readonly T[], R>;
  readonly members: (type: T) => Generator<Y, number, R>;
}

/** Whether one arm of a type names none of a value's members, so whatever holds the value reads it blind: `any`,
 *  `unknown`, `object`, `{}`, and a table whose index values name no members (`Record<string, unknown>`,
 *  `Record<string, string>`). A table typed by its values' members (`Record<string, Copy>`) is not opaque, nor is a
 *  callable or constructable type. A type parameter is judged by each reader; a brand intersection is never opaque. */
export function* opaqueArm<T, Y, R>(port: OpaquePort<T, Y, R>, arm: T): Generator<Y, boolean, R> {
  if (port.flaggedOpaque(arm)) {
    return true;
  }
  if (port.primitive(arm) || port.typeParameter(arm) || port.intersection(arm)) {
    return false;
  }
  const shape = yield* port.shape(arm);
  if (shape.members > 0 || shape.calls > 0 || shape.constructs > 0) {
    return false;
  }
  for (const value of yield* port.indexValues(arm)) {
    if (!(port.primitive(value) || port.flaggedOpaque(value)) && (yield* port.members(value)) > 0) {
      return false;
    }
  }
  return true;
}
