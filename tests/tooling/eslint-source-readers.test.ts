// The shell's own `data-slot` values and the `@orb/ui` directories that wrap Base UI are derived from the sources' syntax trees:
// a comment or a string that spells a slot or the package is no slot and no import, and any quote or brace style is one.
import { expect, plantDir, plantFile, test } from "@orb/testkit/tooling";
import { baseUiDoors } from "../../tooling/src/eslint/motion.ts";
import { shellOwnedSlots } from "../../tooling/src/eslint/shell-slots.ts";

const SHELL = "packages/client/src/features/app-shell";
const PRIMITIVES = "packages/ui/src";

test("the shell's slots are the data-slot attributes its elements write, in any quote or brace style, minus the ones a primitive also writes", ({
  scratch,
}) => {
  const root = plantDir(scratch, "slots");
  plantFile(
    root,
    `${SHELL}/surfaces/rail.tsx`,
    [
      '// the old data-slot="commented" is gone',
      "export const Rail = () => (",
      "  <nav>",
      '    <div data-slot="rail-double" />',
      "    <div data-slot='rail-single' />",
      '    <div data-slot={"rail-braced"} />',
      "    <div data-slot={`rail-template`} />",
      '    <div data-slot={dynamic} data-slot-id="rail-near-miss" />',
      '    <div data-slot="shared-with-primitive" />',
      "  </nav>",
      ");",
      "export const note = 'data-slot=\"spelled-in-a-string\"';",
    ].join("\n"),
  );
  plantFile(root, `${PRIMITIVES}/primitives/panel/panel.tsx`, 'export const Panel = () => <section data-slot="shared-with-primitive" />;');

  expect([...shellOwnedSlots(root)].sort()).toEqual(["rail-braced", "rail-double", "rail-single", "rail-template"]);
});

test("a directory is Base UI-backed when a file imports or re-exports the package, never when a comment or a string names it", ({ scratch }) => {
  const uiRoot = plantDir(scratch, "ui");
  plantFile(uiRoot, "package.json", JSON.stringify({ exports: { "./dialog": "./src/dialog/index.ts" } }));
  plantFile(uiRoot, "src/dialog/dialog.tsx", 'import { Dialog } from "@base-ui/react/dialog";\nexport const D = Dialog.Root;');
  plantFile(uiRoot, "src/reexport/index.ts", 'export { Tabs } from "@base-ui/react";');
  plantFile(uiRoot, "src/commented/note.tsx", "// tracks @base-ui/react@1.7.0, which this file does not import\nexport const N = () => null;");
  plantFile(uiRoot, "src/quoted/note.ts", 'export const PACKAGE = "@base-ui/react";');

  const { srcRoot, dirs } = baseUiDoors(uiRoot);

  expect(dirs.map((dir) => dir.slice(srcRoot.length + 1)).sort()).toEqual(["dialog", "reexport"]);
});
