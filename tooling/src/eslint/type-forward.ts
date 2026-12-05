// A type is imported from its home where it is used; only a door forwards one, and no door below a package root
// forwards another workspace package's type (Core-0 §1.2). knip cannot see a dead forward, so a forward outside a
// door hides unused surface. The config names the doors: this rule reports every forward in the files it runs on.

import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

// Every workspace package is published under this scope.
const WORKSPACE_SCOPE = "@orb/";
const PACKAGES = "packages";
const SOURCE_TARGET = /^\.\/src\/.+\.tsx?$/u;

function exportTargets(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(exportTargets) : [];
}

/** The source files a workspace package's `exports` map names, repo-relative: the package roots, which may forward
 *  any type they publish. */
export function packageRootDoors(repoRoot: string): string[] {
  return readdirSync(join(repoRoot, PACKAGES), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => {
      const manifest: unknown = JSON.parse(readFileSync(join(repoRoot, PACKAGES, name, "package.json"), "utf8"));
      const targets = typeof manifest === "object" && manifest !== null && "exports" in manifest ? exportTargets(manifest.exports) : [];
      return targets.filter((target) => SOURCE_TARGET.test(target)).map((target) => posix.join(PACKAGES, name, target));
    });
}

const FORWARD_MESSAGE =
  "Import the type from its home where it is used; only a door forwards a type: a module's index file, a file that is a module of its own, or a file a package's exports map names.";
const WORKSPACE_MESSAGE = "Import the type from its own package where it is used; a door below a package root never forwards another workspace package's type.";

const workspaceOnly = (options: readonly unknown[]): boolean => {
  const [option] = options;
  return typeof option === "object" && option !== null && "workspaceOnly" in option && option.workspaceOnly === true;
};

/** Reports a type re-exported from another module: `export type { T } from`, `export type * from` and
 *  `export { type T } from`. `workspaceOnly: true` reports only a forward from another workspace package. */
export const noTypeForwardRule: OrbRule = {
  meta: {
    type: "problem",
    schema: [{ type: "object", properties: { workspaceOnly: { type: "boolean" } }, additionalProperties: false }],
  },
  create(context: OrbRuleContext): RuleVisitor {
    const onlyWorkspace = workspaceOnly(context.options);
    const report = (node: TSESTree.Node, source: TSESTree.StringLiteral): void => {
      if (!onlyWorkspace) {
        context.report({ node, message: FORWARD_MESSAGE });
      } else if (source.value.startsWith(WORKSPACE_SCOPE)) {
        context.report({ node, message: WORKSPACE_MESSAGE });
      }
    };
    const named = (node: TSESTree.ExportNamedDeclaration): void => {
      if (node.source === null) {
        return;
      }
      if (node.exportKind === "type") {
        report(node, node.source);
        return;
      }
      for (const specifier of node.specifiers) {
        if (specifier.exportKind === "type") {
          report(specifier, node.source);
        }
      }
    };
    const all = (node: TSESTree.ExportAllDeclaration): void => {
      if (node.exportKind === "type") {
        report(node, node.source);
      }
    };
    return { ExportNamedDeclaration: named, ExportAllDeclaration: all };
  },
};
