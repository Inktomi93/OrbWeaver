// The plugin-author skill set the buddy reads at /skills (D366). It ships inside the SDK package, so its version is the
// SDK's. Each skill names the author surface it covers, and the check fails a declared SDK name or registry member no
// skill covers, and a covered name that is not part of the surface. The generated index lists every skill by name.

import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pluginManifestSchema } from "@orb/contracts/plugin";
import { PLUGIN_AUTHOR_SUPPORT } from "@orb/plugin-toolchain";
import ts from "typescript";
import { pnpmInvocation } from "../floor/host/platform.ts";
import { spawnNiced } from "../floor/process/proc.ts";
import { inheritedProcessEnv } from "../floor/process/process-env.ts";

/** The SDK package's directory of skills; its `files` list ships it. */
export const SKILLS_DIRECTORY = "skills";
/** The generated index the buddy reads first. */
export const SKILL_INDEX = "README.md";

const SKILL_EXTENSION = ".md";
const DECLARATION_EXTENSION = ".d.ts";
const SKILL_NAME = /^[a-z][a-z0-9-]*$/u;
const FRONT_MATTER = /^---\nname: (?<name>.+)\ndescription: (?<description>.+)\ncovers: (?<covers>.+)\n---\n/u;

/** The prefix each registry member's name takes in a skill's `covers` list; a declared SDK name takes none. */
const SURFACE_PREFIX = {
  capability: "capability:",
  hook: "hook:",
  transform: "transform:",
  anchor: "anchor:",
  tier: "tier:",
  placement: "placement:",
  manifest: "manifest:",
} as const;

interface AuthorSkill {
  readonly name: string;
  readonly description: string;
  readonly covers: readonly string[];
}

/** Why a skill file or the skill set breaks the format the check reads. */
export class SkillSetError extends Error {
  override readonly name = "SkillSetError";
}

// Parse one skill file's front matter. `file` is its name inside the skills directory.
function parseAuthorSkill(file: string, text: string): AuthorSkill {
  const match = FRONT_MATTER.exec(text);
  const stem = file.slice(0, -SKILL_EXTENSION.length);
  if (match?.groups === undefined) {
    throw new SkillSetError(`${file}: a skill opens with "---", then name, description and covers lines, then "---"`);
  }
  const { name = "", description = "", covers = "" } = match.groups;
  if (name !== stem || !SKILL_NAME.test(name)) {
    throw new SkillSetError(`${file}: the name must be the file's stem in lower-case kebab form, found "${name}"`);
  }
  return { name, description: description.trim(), covers: covers.split(",").map((entry) => entry.trim()) };
}

function namesOf(statement: ts.Statement): readonly string[] {
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isFunctionDeclaration(statement)) {
    return statement.name === undefined ? [] : [statement.name.text];
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) => (ts.isIdentifier(declaration.name) ? [declaration.name.text] : []));
  }
  // `declare global { … }` in an entry declares the realm's globals.
  if (ts.isModuleDeclaration(statement) && statement.body !== undefined && ts.isModuleBlock(statement.body)) {
    return statement.body.statements.flatMap(namesOf);
  }
  return [];
}

// Every top-level name the SDK's declaration files declare, including each entry's `declare global` members.
function sdkDeclaredNames(declarations: ReadonlyMap<string, string>): ReadonlySet<string> {
  return new Set(
    [...declarations].flatMap(([file, text]) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS).statements.flatMap(namesOf)),
  );
}

/** The registry members a skill must also cover: the support registry's closed lists and the manifest's fields. */
function registryNames(): readonly string[] {
  const { capabilities, hooks, ui } = PLUGIN_AUTHOR_SUPPORT;
  return [
    ...capabilities.map(({ capability }) => `${SURFACE_PREFIX.capability}${capability}`),
    ...[...hooks.events.chat, ...hooks.events.domain].map(({ name }) => `${SURFACE_PREFIX.hook}${name}`),
    ...hooks.promptTransforms.map(({ name }) => `${SURFACE_PREFIX.transform}${name}`),
    ...ui.surfaces.map(({ anchor }) => `${SURFACE_PREFIX.anchor}${anchor}`),
    ...ui.tiers.map(({ tier }) => `${SURFACE_PREFIX.tier}${tier}`),
    ...ui.commandPlacements.map(({ target }) => `${SURFACE_PREFIX.placement}${target}`),
    ...Object.keys(pluginManifestSchema.shape).map((field) => `${SURFACE_PREFIX.manifest}${field}`),
  ];
}

// Each uncovered surface name and each covered name outside the surface, as one line per problem.
function skillCoverageProblems(declared: ReadonlySet<string>, skills: readonly AuthorSkill[]): readonly string[] {
  const surface = new Set([...declared, ...registryNames()]);
  const covered = new Set(skills.flatMap((skill) => skill.covers));
  return [
    ...[...surface].filter((name) => !covered.has(name)).map((name) => `no skill covers ${name}`),
    ...skills.flatMap((skill) =>
      skill.covers.filter((name) => !surface.has(name)).map((name) => `${skill.name} covers ${name}, which the SDK and the registries do not name`),
    ),
  ].toSorted();
}

// The generated `/skills` index: every skill's name, what it teaches, and how to load it.
function renderSkillIndex(skills: readonly AuthorSkill[]): string {
  return [
    "# Plugin author skills",
    "",
    "This index is generated by `pnpm plugin:author-support` from each skill's front matter.",
    "Load a skill by name when the task needs it: `cat /skills/<name>.md`.",
    "",
    "| Skill | Teaches |",
    "| - | - |",
    ...skills.toSorted((left, right) => left.name.localeCompare(right.name)).map(({ name, description }) => `| \`${name}\` | ${description} |`),
    "",
  ].join("\n");
}

async function filesEndingWith(directory: string, extension: string): Promise<readonly string[]> {
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => entry.name)
    .toSorted();
}

interface SkillSet {
  readonly skills: readonly AuthorSkill[];
  readonly declared: ReadonlySet<string>;
}

async function readSkillSet(sdkDirectory: string): Promise<SkillSet> {
  const skillDirectory = join(sdkDirectory, SKILLS_DIRECTORY);
  const skillFiles = (await filesEndingWith(skillDirectory, SKILL_EXTENSION)).filter((file) => file !== SKILL_INDEX);
  const skills = await Promise.all(skillFiles.map(async (file) => parseAuthorSkill(file, await readFile(join(skillDirectory, file), "utf8"))));
  const declarationFiles = await filesEndingWith(sdkDirectory, DECLARATION_EXTENSION);
  const declarations = new Map(await Promise.all(declarationFiles.map(async (file) => [file, await readFile(join(sdkDirectory, file), "utf8")] as const)));
  return { skills, declared: sdkDeclaredNames(declarations) };
}

/** Every reason the SDK's skill set cannot ship: a coverage gap, a stray covered name or a stale index. */
export async function skillSetProblems(sdkDirectory: string): Promise<readonly string[]> {
  const { skills, declared } = await readSkillSet(sdkDirectory);
  const index = await readFile(join(sdkDirectory, SKILLS_DIRECTORY, SKILL_INDEX), "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  });
  const stale = index === renderSkillIndex(skills) ? [] : [`${SKILLS_DIRECTORY}/${SKILL_INDEX} is stale; run pnpm plugin:author-support`];
  return [...skillCoverageProblems(declared, skills), ...stale];
}

/** Write the generated index for the SDK's current skills. */
export async function writeSkillIndex(sdkDirectory: string): Promise<void> {
  const { skills } = await readSkillSet(sdkDirectory);
  const path = join(sdkDirectory, SKILLS_DIRECTORY, SKILL_INDEX);
  const temporary = `${path}.tmp-${process.pid}`;
  try {
    await writeFile(temporary, renderSkillIndex(skills));
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Pack the SDK, skill set included, into `outputDirectory` with the same `pnpm pack` every release asset takes.
 * @throws {@link SkillSetError} before packing when the skill set cannot ship, so a release never skips a skill
 */
export async function packPluginSdk(sdkDirectory: string, outputDirectory: string): Promise<void> {
  const problems = await skillSetProblems(sdkDirectory);
  if (problems.length > 0) {
    throw new SkillSetError(`the SDK's skill set cannot ship:\n${problems.join("\n")}`);
  }
  const invocation = pnpmInvocation({
    ambient: inheritedProcessEnv(),
    platform: process.platform,
    nodePath: process.execPath,
    args: ["--config.verify-deps-before-run=false", "pack", "--pack-destination", outputDirectory],
  });
  if (invocation.kind === "refused") {
    throw new Error(invocation.reason);
  }
  const result = await spawnNiced(invocation.command, invocation.args, { cwd: sdkDirectory });
  if (result.code !== 0) {
    throw new Error(`pnpm pack failed for ${sdkDirectory}: ${result.stderr.trim()}`);
  }
}
