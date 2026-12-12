// An optional cancel is one a caller can drop without a word, and a dropped cancel never reaches the provider call or the
// workload (Spine-TypeScript-and-Patterns §4). This rule judges every slot by the type the checker resolves, never by
// how the type is spelled: a parameter, a member or a class field whose value is an `AbortSignal` may not be optional,
// defaulted or nullable, and neither may one whose value is a bag that holds a signal, however the bag is named, aliased,
// intersected or imported. A library's bag such as `RequestInit` keeps the optional signal its own contract declares, so
// a slot typed by one is the library's shape, not ours. A bag whose signal member a mapped type made optional (`Partial<Opts>`) is refused where the
// mapped type is written, since its own member reads as required.
//
// `AbortSignal` is the platform's: the global type the program resolves under that name, declared by the default library
// or by the runtime's own type package, so a type of ours under the same name is not it. The `Signal` type parameter the
// isomorphic packages bind a signal through is unresolved at its declaration; the selector arm beside
// `OPTIONAL_SIGNAL_SYNTAX` in eslint.config.ts owns that spelling.

import type { RuleVisitor } from "@eslint/core";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { librarySources } from "./library-source.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "Require the AbortSignal: thread the caller's real signal, and where none exists above, create one with a comment that says why (docs/law/Spine-TypeScript-and-Patterns.md).";
const ABORT_SIGNAL = "AbortSignal";

function isNullish(type: ts.Type): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  return (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

const admitsNothing = (type: ts.Type): boolean => (type.isUnion() ? type.types.some(isNullish) : isNullish(type));

type Slot = ts.ParameterDeclaration | ts.PropertySignature | ts.PropertyDeclaration;

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
const isOptionalSymbol = (symbol: ts.Symbol): boolean => (symbol.flags & ts.SymbolFlags.Optional) !== 0;

/** Refuses an optional, defaulted or nullable slot whose value is an `AbortSignal` or a bag holding one. */
export const requiredSignalRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const sources = librarySources(program, context.cwd);
    return {
      Program: (root) => {
        const file = toTs.get(root);
        const platform = checker.resolveName(ABORT_SIGNAL, file, ts.SymbolFlags.Type, false);
        const platformDeclared =
          platform !== undefined &&
          (platform.declarations ?? []).length > 0 &&
          (platform.declarations ?? []).every((declaration) => {
            const source = declaration.getSourceFile();
            return sources.isDefaultLibrary(source) || sources.isLibrary(source);
          });
        if (platform === undefined || !platformDeclared) {
          return;
        }
        const isSignal = (type: ts.Type): boolean => {
          const present = checker.getNonNullableType(type);
          return (present.isUnion() ? present.types : [present]).some((arm) => arm.getSymbol() === platform);
        };
        // A library's bag (`RequestInit`) keeps the optional signal its own contract declares; only a bag of ours must carry one.
        const declaredHere = (member: ts.Symbol): boolean =>
          (member.declarations ?? []).some((declaration) => {
            const source = declaration.getSourceFile();
            return !(sources.isDefaultLibrary(source) || sources.isLibrary(source));
          });
        const signalMembers = (type: ts.Type): readonly ts.Symbol[] => {
          const present = checker.getNonNullableType(type);
          return (present.isUnion() ? present.types : [present]).flatMap((arm) =>
            isSignal(arm) ? [] : checker.getPropertiesOfType(arm).filter((member) => declaredHere(member) && isSignal(checker.getTypeOfSymbol(member))),
          );
        };
        // A member the slot syntax itself left optional or nullable is judged at its own declaration; one a mapped type
        // made optional has no such declaration, so the slot that writes the mapped type answers for it.
        const mappedOptional = (member: ts.Symbol): boolean =>
          (isOptionalSymbol(member) || admitsNothing(checker.getTypeOfSymbol(member))) &&
          !(member.declarations ?? []).some((declaration) => (isSlot(declaration) ? slotIsOptional(declaration) : false));
        const slotType = (slot: Slot | ts.TypeAliasDeclaration): ts.Type =>
          slot.type === undefined ? checker.getTypeAtLocation(slot.name) : checker.getTypeFromTypeNode(slot.type);
        const slotIsOptional = (slot: Slot): boolean =>
          slot.questionToken !== undefined || (ts.isParameter(slot) && slot.initializer !== undefined) || admitsNothing(slotType(slot));
        const report = (node: ts.Node): void => {
          context.report({
            loc: { start: context.sourceCode.getLocFromIndex(node.getStart()), end: context.sourceCode.getLocFromIndex(node.getEnd()) },
            message: MESSAGE,
          });
        };
        // `Lib["signal"]` restates a library member as the library declares it; the slot is the library's optional signal,
        // read where it is turned into a required one.
        const restatesLibraryMember = (slot: Slot): boolean => {
          const annotation = slot.type;
          if (annotation === undefined || !ts.isIndexedAccessTypeNode(annotation) || !ts.isLiteralTypeNode(annotation.indexType)) {
            return false;
          }
          const { literal } = annotation.indexType;
          const member = ts.isStringLiteral(literal) ? checker.getPropertyOfType(checker.getTypeFromTypeNode(annotation.objectType), literal.text) : undefined;
          return member !== undefined && !declaredHere(member);
        };
        const judge = (node: ts.Node): void => {
          if (isSlot(node) && !restatesLibraryMember(node)) {
            const type = slotType(node);
            const holds = isSignal(type) || signalMembers(type).length > 0;
            if ((slotIsOptional(node) && holds) || signalMembers(type).some(mappedOptional)) {
              report(node);
            }
          } else if (ts.isTypeAliasDeclaration(node) && signalMembers(slotType(node)).some(mappedOptional)) {
            report(node);
          }
          node.forEachChild(judge);
        };
        judge(file);
      },
    };
  },
};

function isSlot(node: ts.Node): node is Slot {
  return ts.isParameter(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node);
}
