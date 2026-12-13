// Renames one declared identifier and every reference that resolves to it, by binding, never by text.
// The declaring file makes every edit from `references()`: once it is renamed, a use in another file no longer resolves.
// The workflow commits the edits in other files; the transform alone keeps the declaring file's own, which is all a
// single-file fixture holds. `tests-crossfile/` runs the workflow.
// An aliased type-only import and a `const { x } = await import()` destructure are not references: `move-import-names` rename-in-place finishes them.

import type { Codemod, Edit, GetSelector, SgNode, SgRoot } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files as targetFiles } from "codemod/files";
import { symbols } from "codemod/semantic";

// The config lives in the target directory so a directory fixture can carry its own.
const DEFAULT_CONFIG_FILE = "codemod-rename.json";
const TS_EXTENSION = ".ts";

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

function readConfig(params: Record<string, string> | undefined): RenameConfig {
  const file = params?.["file"];
  const from = params?.["from"];
  const to = params?.["to"];
  if (file !== undefined && from !== undefined && to !== undefined) {
    return { file, from, to };
  }
  const parsed: unknown = JSON.parse(targetFiles.read(params?.["config"] ?? DEFAULT_CONFIG_FILE));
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

interface RenameEdits {
  /** The edits in the file the transform was handed. */
  readonly own: readonly Edit[];
  /** The edits in other files, each carrying its file for `commitChanges`. */
  readonly others: readonly Edit[];
}

/** Every edit the rename makes, or none when `root` is not the configured declaring file. */
export function renameEdits(root: SgRoot<TS>, params: Record<string, string> | undefined): RenameEdits {
  const config = readConfig(params);
  if (!config.file.endsWith(TS_EXTENSION)) {
    throw new Error(`rename config: the workflow parses only .ts files, so ${config.file} is never reached`);
  }
  if (root.relativeFilename() !== config.file) {
    return { own: [], others: [] };
  }
  const declaration = findDeclaration(root.root(), config.from);
  if (declaration === null) {
    return { own: [], others: [] };
  }
  // A declaration's name is never a shorthand property, so it takes the new name as it stands.
  const own: Edit[] = [declaration.replace(config.to)];
  const others: Edit[] = [];
  for (const { node } of symbols("typescript").references.get(declaration.key()) ?? []) {
    if (node.text() !== config.from || node.range().start.index === declaration.range().start.index) {
      continue;
    }
    (node.getRoot().relativeFilename() === config.file ? own : others).push(renameEdit(node, config));
  }
  return { own, others };
}

const codemod: Codemod<TS> = (root, options) => {
  const { own } = renameEdits(root, options.params);
  return Promise.resolve(own.length === 0 ? null : root.root().commitEdits([...own]));
};

export default codemod;
