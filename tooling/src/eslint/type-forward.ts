// A type is imported from its home where it is used; only a door forwards one, and no door below a package root
// forwards another workspace package's type (Core-0 §1.2). knip cannot see a dead forward, so a forward outside a
// door hides unused surface. The config names the doors: this rule reports every forward in the files it runs on.
// A forward is `export type ... from`, or an export of a name the file imported as a type: the two spellings forward
// the same type. D327 keeps one exception: a foundation env policy module forwards the types of its own contract
// module, so the config names that contract as `contractHome` for those modules and the rule admits its forwards.

import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

// Every workspace package is published under this scope.
const WORKSPACE_SCOPE = "@orb/";
const PACKAGES = "packages";
const SOURCE_TARGET = /^\.\/.+\.tsx?$/u;

function exportTargets(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(exportTargets) : [];
}

/** The TypeScript files a workspace package's `exports` map names, repo-relative: the package roots, which may forward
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

interface ForwardOptions {
  readonly workspaceOnly: boolean;
  readonly contractHome: string | null;
}

function forwardOptions(options: readonly unknown[]): ForwardOptions {
  const [option] = options;
  if (typeof option !== "object" || option === null) {
    return { workspaceOnly: false, contractHome: null };
  }
  return {
    workspaceOnly: "workspaceOnly" in option && option.workspaceOnly === true,
    contractHome: "contractHome" in option && typeof option.contractHome === "string" ? option.contractHome : null,
  };
}

// The import a name was bound by in this file, when the import binds it as a type.
function typeImportOf(context: OrbRuleContext, local: TSESTree.Identifier, exportedAsType: boolean): TSESTree.ImportDeclaration | null {
  for (let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(local); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(local.name);
    if (variable === undefined) {
      continue;
    }
    const definition = variable.defs[0];
    if (definition?.type !== TSESLint.Scope.DefinitionType.ImportBinding || definition.parent.type !== AST_NODE_TYPES.ImportDeclaration) {
      return null;
    }
    const declaration = definition.parent;
    const specifier = definition.node;
    const importedAsType = declaration.importKind === "type" || (specifier.type === AST_NODE_TYPES.ImportSpecifier && specifier.importKind === "type");
    return importedAsType || exportedAsType ? declaration : null;
  }
  return null;
}

/** Reports a type re-exported from another module: `export type { T } from`, `export type * from`,
 *  `export { type T } from`, and an export of a name the file imported as a type. `workspaceOnly: true` reports only a
 *  forward from another workspace package; `contractHome` admits a forward from that one module (D327). */
export const noTypeForwardRule: OrbRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { workspaceOnly: { type: "boolean" }, contractHome: { type: "string" } },
        additionalProperties: false,
      },
    ],
  },
  create(context: OrbRuleContext): RuleVisitor {
    const options = forwardOptions(context.options);
    const report = (node: TSESTree.Node, source: TSESTree.StringLiteral): void => {
      if (source.value === options.contractHome) {
        return;
      }
      if (!options.workspaceOnly) {
        context.report({ node, message: FORWARD_MESSAGE });
      } else if (source.value.startsWith(WORKSPACE_SCOPE)) {
        context.report({ node, message: WORKSPACE_MESSAGE });
      }
    };
    const local = (node: TSESTree.ExportNamedDeclarationWithoutSource): void => {
      for (const specifier of node.specifiers) {
        const imported = typeImportOf(context, specifier.local, node.exportKind === "type" || specifier.exportKind === "type");
        if (imported !== null) {
          report(specifier, imported.source);
        }
      }
    };
    const named = (node: TSESTree.ExportNamedDeclaration): void => {
      if (node.source === null) {
        local(node);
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
