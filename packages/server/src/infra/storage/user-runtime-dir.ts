// The PER-USER runtime-state root (inference program §8.4-2): `<USER_RUNTIME_DIR>/<ownerId>/<tool>/`, mode 0700,
// the directory every agent-sdk spawn for that user sets `CLAUDE_CONFIG_DIR`/`ANTHROPIC_CONFIG_DIR` to. One user's
// runtime writes (history, statsig, its own settings) never share a directory with another's — sharing one is
// the pipe the old env firewall existed to close. An API-key child gets one more level, its credential's own
// directory under `claude-api/`, because the runtime writes that key's organization caches there (D372). Every segment
// rides the CAS's own path-segment rule.
//
// Every agent-sdk spawn starts in `<USER_RUNTIME_DIR>/spawn-cwd`, an empty directory the server owns, so the runtime
// never reads or writes the install's own tree, and one fixed path keeps the context it records the same across turns.
// The segments cannot collide with an owner's: a TypeID never holds a hyphen.
//
// Every spawn also loads the plugin in `<USER_RUNTIME_DIR>/agent-sdk-plugin` (`AGENT_SDK_PLUGIN_FILES`), which keeps
// the runtime's host-context reminders (working directory, repository and worktree state, platform, shell, OS, model
// id, date) out of every request on every install kind. The runtime skips a missing plugin path without an error and
// then sends every reminder, so each spawn checks the files first and rewrites any that is missing or differs: a
// deleted directory, a cleaned temp tree or an older version's files never reach a spawn. A rewrite lands through a
// rename, because a child that is loading the module beside it must never read a truncated file.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ClaudeRuntimeScope } from "@orb/inference";
import { AGENT_SDK_PLUGIN_FILES } from "@orb/inference";
import { isMissingFile } from "@orb/kit/guards";
import type { UserId } from "@orb/kit/ids";
import type { UserRuntimeDirs } from "./contract.ts";

/** A TypeID (`user_…`, `user_credential_…`) is `[a-z0-9_]+`; anything else could escape the root and is refused before
 *  a path is built. */
const PATH_SEGMENT = /^[a-z0-9_]+$/;
const SPAWN_CWD_SEGMENT = "spawn-cwd";
const SPAWN_PLUGIN_SEGMENT = "agent-sdk-plugin";
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const REWRITE_SUFFIX = ".rewrite";

function textAt(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    throw error;
  }
}

function ensureSpawnPlugin(dir: string): void {
  for (const file of AGENT_SDK_PLUGIN_FILES) {
    const path = join(dir, ...file.path);
    if (textAt(path) === file.text) {
      continue;
    }
    mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE });
    const staged = `${path}${REWRITE_SUFFIX}`;
    writeFileSync(staged, file.text, { mode: PRIVATE_FILE_MODE });
    renameSync(staged, path);
  }
}

function assertSegment(segment: string): string {
  if (!PATH_SEGMENT.test(segment)) {
    throw new Error(`userRuntimeDir: refusing path segment ${JSON.stringify(segment)}`);
  }
  return segment;
}

function scopeSegments(scope: ClaudeRuntimeScope): readonly string[] {
  switch (scope.tool) {
    case "claude":
      return [scope.tool];
    case "claude-api":
      return [scope.tool, assertSegment(scope.credentialId)];
    default: {
      const exhaustive: never = scope;
      throw new Error(`userRuntimeDir: unknown scope ${JSON.stringify(exhaustive)}`);
    }
  }
}

export function createUserRuntimeDirs(root: string): UserRuntimeDirs {
  const base = resolve(root);
  const pathOf = (ownerId: UserId, scope: ClaudeRuntimeScope): string => join(base, assertSegment(ownerId), ...scopeSegments(scope));
  const pluginDir = join(base, SPAWN_PLUGIN_SEGMENT);
  return {
    dirFor: (ownerId, scope): string => {
      const dir = pathOf(ownerId, scope);
      mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      return dir;
    },
    remove: (ownerId, scope): void => {
      rmSync(pathOf(ownerId, scope), { recursive: true, force: true });
    },
    spawnCwd: (): string => {
      const dir = join(base, SPAWN_CWD_SEGMENT);
      mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      return dir;
    },
    spawnPlugin: (): string => {
      ensureSpawnPlugin(pluginDir);
      return pluginDir;
    },
  };
}
