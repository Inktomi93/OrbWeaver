// The import specifier a codemod writes for a plan's target, read against the importing package's `imports` map.
// `importSpecifier` in `tooling/src/floor/shared-facts/import-specifier.ts` holds the spelling policy; this file reads a
// package manifest and a plan's `from` for it.
//
// A plan's own relative or `#` specifier is read against the importing file and rewritten to the policy form, never
// copied: one spelling in every planned file climbs or crosses a boundary in some of them. The target it names is
// unambiguous, so a rewrite loses nothing a refusal would keep.

import { importSpecifier, packageOf, planTarget } from "../../floor/shared-facts/import-specifier.ts";
import type { PlanReader } from "./plan.ts";
import { optionalField, parsePlan, planEntries, planObject, planValue } from "./plan.ts";

/**
 * A `package.json`'s `imports` map, in its order: each alias to its target, a path pattern or a conditions object. A
 * manifest with no map has none; a map that is not an object is refused.
 */
export const planImports: PlanReader<ReadonlyMap<string, unknown>> = (value, at) =>
  optionalField(planObject(value, at), at, "imports", planEntries(planValue)) ?? new Map<string, unknown>();

/** The keys of a package's `imports` map, from its `package.json` text. */
export const importAliases = (packageJson: string): readonly string[] => [...parsePlan(packageJson, planImports).keys()];

/**
 * The specifier `importer` writes for a plan's `from`: a repository path, or a relative or `#` specifier read against
 * `importer`, becomes the policy's form, read against its package's `imports` map through `readPackageJson`; a package
 * specifier comes back unchanged.
 */
export function planSpecifier(importer: string, planned: string, readPackageJson: (pkg: string) => string): string {
  const from = planTarget(importer, planned);
  const pkg = packageOf(from);
  return pkg === undefined ? importSpecifier(importer, from, []) : importSpecifier(importer, from, importAliases(readPackageJson(pkg)));
}
