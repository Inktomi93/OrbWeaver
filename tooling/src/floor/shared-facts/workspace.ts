// The pnpm workspace's members, read from `pnpm-workspace.yaml` and each member's manifest. A list of packages comes
// from here, never from a `packages/*` glob, which drops tooling and the testkit.
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/** The manifest that lists a pnpm workspace's packages, at the workspace root. */
export const WORKSPACE_MANIFEST = "pnpm-workspace.yaml";

const WorkspaceManifest = z.object({ packages: z.array(z.string().min(1)) }).strip();
const MemberManifest = z.object({ name: z.string().trim().min(1) }).strip();
const SOURCE_DIRECTORY = "src";

/** One workspace member: its package name, its directory and the root of its source, all repository-relative. A member
 *  with no `src` directory holds its source at its own root. */
export interface WorkspaceMember {
  readonly name: string;
  readonly directory: string;
  readonly sourceRoot: string;
}

/** The directory of every member the workspace manifest under `root` lists, repository-relative and sorted. */
export function workspaceDirectories(root: string): readonly string[] {
  const { packages } = WorkspaceManifest.parse(parse(readFileSync(join(root, WORKSPACE_MANIFEST), "utf8")));
  return packages
    .flatMap((pattern) => globSync(`${pattern}/package.json`, { cwd: root }).map((manifest) => dirname(manifest).replaceAll("\\", "/")))
    .toSorted();
}

/** Every member the workspace manifest under `root` lists, by directory. */
export function workspaceMembers(root: string): readonly WorkspaceMember[] {
  return workspaceDirectories(root).map((directory) => {
    const { name } = MemberManifest.parse(JSON.parse(readFileSync(join(root, directory, "package.json"), "utf8")));
    const source = `${directory}/${SOURCE_DIRECTORY}`;
    return { name, directory, sourceRoot: existsSync(join(root, source)) ? source : directory };
  });
}
