// The declarations of the CSS a Tailwind candidate compiles to, read from the css-tree AST so a reshaped layout (a
// minified body, two declarations on a line, a value over several lines) reads the same. The compiler's output is the
// input, never an author's stylesheet.
import { generate, parse, walk } from "@eslint/css-tree";

export interface CompiledDeclaration {
  readonly property: string;
  /** The value as css-tree prints it, with ` !important` appended when the declaration carries it. */
  readonly value: string;
  /** The names of the at-rules the declaration sits inside, outermost first. */
  readonly atRules: readonly string[];
}

/** Every declaration in `css`, in document order, nested rules and at-rule blocks included. */
export function compiledDeclarations(css: string): readonly CompiledDeclaration[] {
  const found: CompiledDeclaration[] = [];
  const open: string[] = [];
  walk(parse(css, { positions: false }), {
    enter(node): void {
      if (node.type === "Atrule") {
        open.push(node.name.toLowerCase());
      } else if (node.type === "Declaration" && this.atrulePrelude === null) {
        // An `@supports (prop: value)` condition parses as a declaration, but it declares nothing.
        found.push({ property: node.property, value: `${generate(node.value).trim()}${node.important === false ? "" : " !important"}`, atRules: [...open] });
      }
    },
    leave(node): void {
      if (node.type === "Atrule") {
        open.pop();
      }
    },
  });
  return found;
}
