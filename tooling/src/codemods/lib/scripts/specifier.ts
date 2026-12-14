// Probe for `importSpecifier` in `tooling/src/floor/shared-facts/import-specifier.ts`, read against a manifest by
// `lib/specifier.ts`: reports the specifier each `probe("<importer>", "<target>", "<package.json text>", "<door>"...)`
// call gets, or the refusal; the doors named after the manifest are the front doors that carry the import.
// Its fixtures are `lib/tests-specifier/`.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { importSpecifier } from "../../../floor/shared-facts/import-specifier.ts";
import { attach, withCounts } from "../../tally.ts";
import { importAliases } from "../specifier.ts";
import { stringText } from "../syntax.ts";

const PROBE: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", regex: "^probe$" } } };

export const getSelector: GetSelector<TSX> = () => PROBE;

function specifierOf(importer: string, target: string, packageJson: string, doors: readonly string[]): string {
  try {
    return importSpecifier(importer, target, importAliases(packageJson), (door) => doors.includes(door));
  } catch (error) {
    return `refused: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const codemod: Codemod<TSX> = withCounts((root) => {
  attach(
    "specifiers",
    root
      .root()
      .findAll(PROBE)
      .map((call) => {
        const [importer = "", target = "", packageJson = "{}", ...doors] = (call.field("arguments")?.children() ?? [])
          .filter((argument) => argument.isNamed())
          .map((argument) => stringText(argument) ?? "");
        return `${importer} -> ${target}: ${specifierOf(importer, target, packageJson, doors)}`;
      }),
  );
  return Promise.resolve(null);
});

export default codemod;
