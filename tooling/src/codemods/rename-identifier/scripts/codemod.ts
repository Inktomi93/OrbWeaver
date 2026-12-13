// Renames one declared identifier and every reference that resolves to it, by binding, never by text.
// Every edit runs from the declaring file through `references()`; `tests-crossfile/` holds the multi-file cases for `jssg run`.
// An aliased type-only import and a `const { x } = await import()` destructure are not references: `move-import-names` rename-in-place finishes them.

import type { Codemod, Edit, GetSelector, SgNode, SgRoot } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files as targetFiles } from "codemod/files";
import { symbols } from "codemod/semantic";
import { join } from "path";

// The config lives in the target directory so a directory fixture can carry its own; the sandbox allows that read.
const DEFAULT_CONFIG_FILE = "codemod-rename.json";

interface RenameConfig {
  /** Path of the declaring file, relative to the target directory. */
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

const DECLARATION_PARENTS = [
  "function_declaration",
  "generator_function_declaration",
  "class_declaration",
  "abstract_class_declaration",
  "variable_declarator",
  "type_alias_declaration",
  "interface_declaration",
] as const;

const SHORTHAND_KINDS = new Set(["shorthand_property_identifier", "shorthand_property_identifier_pattern"]);

// The declaring file comes from the config, which a selector cannot read, so every file reaches the transform.
export const getSelector: GetSelector<TS> = () => ({ rule: { kind: "program" } });

function readConfig(targetDir: string, params: Record<string, string> | undefined): RenameConfig {
  const file = params?.["file"];
  const from = params?.["from"];
  const to = params?.["to"];
  if (file !== undefined && from !== undefined && to !== undefined) {
    return { file, from, to };
  }
  const parsed: unknown = JSON.parse(targetFiles.read(join(targetDir, params?.["config"] ?? DEFAULT_CONFIG_FILE)));
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("rename config: expected an object with file, from and to");
  }
  const candidate = parsed as Partial<Record<keyof RenameConfig, unknown>>;
  if (typeof candidate.file !== "string" || typeof candidate.from !== "string" || typeof candidate.to !== "string") {
    throw new Error("rename config: file, from and to must be strings");
  }
  return { file: candidate.file, from: candidate.from, to: candidate.to };
}

/** The identifier that declares `name` at module level, or null when this file declares no such symbol. */
function findDeclaration(rootNode: SgNode<TS>, name: string): SgNode<TS> | null {
  return rootNode.find({
    rule: {
      any: [{ kind: "identifier" }, { kind: "type_identifier" }],
      regex: `^${name}$`,
      inside: { any: DECLARATION_PARENTS.map((kind) => ({ kind })) },
    },
  });
}

/** `{ from }` means key `from`, value `from`; the key must survive the rename. */
function renameEdit(node: SgNode, config: RenameConfig): Edit {
  return node.replace(SHORTHAND_KINDS.has(node.kind()) ? `${config.from}: ${config.to}` : config.to);
}

function editsFor(nodes: readonly SgNode[], config: RenameConfig): Edit[] {
  return nodes.filter((node) => node.text() === config.from).map((node) => renameEdit(node, config));
}

const codemod: Codemod<TS> = (root, options) => {
  const config = readConfig(options.targetDir, options.params);
  const declaringFile = join(options.targetDir, config.file);
  if (root.filename() !== declaringFile && !root.filename().endsWith(`/${config.file}`)) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const declaration = findDeclaration(rootNode, config.from);
  if (declaration === null) {
    return Promise.resolve(null);
  }
  // A declaration's name is never a shorthand property, so it takes the new name as it stands.
  const ownEdits: Edit[] = [declaration.replace(config.to)];
  // The lookup is language-neutral, so the uses it reaches are untyped nodes; the edits read only their kind and text.
  const byFile = new Map<string, { readonly root: SgRoot; readonly nodes: SgNode[] }>();
  for (const { node } of symbols("typescript").references.get(declaration.key()) ?? []) {
    const fileRoot = node.getRoot();
    const group = byFile.get(fileRoot.filename()) ?? { root: fileRoot, nodes: [] };
    group.nodes.push(node);
    byFile.set(fileRoot.filename(), group);
  }
  for (const [filename, { root: other, nodes }] of byFile) {
    if (filename === root.filename()) {
      ownEdits.push(
        ...editsFor(
          nodes.filter((node) => node.range().start.index !== declaration.range().start.index),
          config,
        ),
      );
      continue;
    }
    const edits = editsFor(nodes, config);
    if (edits.length > 0) {
      other.write(other.root().commitEdits(edits));
    }
  }
  return Promise.resolve(rootNode.commitEdits(ownEdits));
};

export default codemod;
