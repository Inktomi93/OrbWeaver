import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const SHELL_SOURCES = "packages/client/src/features/app-shell/**/*.tsx";
const PRIMITIVE_SOURCES = "packages/ui/src/**/*.tsx";
const SLOT_ATTRIBUTE = "data-slot";
const SLOT_VALUE = /^[a-z0-9-]+$/u;

/** The plain string a JSX attribute holds: `a="x"`, `a={"x"}` or an interpolation-free template. */
function attributeText(attribute: ts.JsxAttribute): string | undefined {
  const { initializer } = attribute;
  const written = initializer !== undefined && ts.isJsxExpression(initializer) ? initializer.expression : initializer;
  return written !== undefined && ts.isStringLiteralLike(written) ? written.text : undefined;
}

/** Every `data-slot` value a file writes on a JSX element, read from its syntax tree: a comment or a string that spells one is no slot. */
function slotsIn(file: string, text: string): string[] {
  if (!text.includes(SLOT_ATTRIBUTE)) {
    return [];
  }
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const value = ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === SLOT_ATTRIBUTE ? attributeText(node) : undefined;
    if (value !== undefined && SLOT_VALUE.test(value)) {
      found.push(value);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
  return found;
}

function slotsDeclaredIn(root: string, pattern: string): Set<string> {
  const slots = new Set<string>();
  for (const file of globSync(pattern, { cwd: root })) {
    for (const slot of slotsIn(file, readFileSync(join(root, file), "utf8"))) {
      slots.add(slot);
    }
  }
  return slots;
}

/** The `data-slot` values the app shell feature renders itself; a slot a primitive also renders belongs to the primitive. */
export function shellOwnedSlots(root: string): ReadonlySet<string> {
  const primitives = slotsDeclaredIn(root, PRIMITIVE_SOURCES);
  return new Set([...slotsDeclaredIn(root, SHELL_SOURCES)].filter((slot) => !primitives.has(slot)));
}
