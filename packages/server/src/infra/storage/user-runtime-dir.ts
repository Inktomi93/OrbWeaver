// The PER-USER runtime-state root (inference program §8.4-2): `<USER_RUNTIME_DIR>/<ownerId>/<tool>/`, mode 0700,
// the directory every agent-sdk spawn for that user sets `CLAUDE_CONFIG_DIR`/`ANTHROPIC_CONFIG_DIR` to. One user's
// runtime writes (history, statsig, its own settings) never share a directory with another's — sharing one is
// the pipe the old env firewall existed to close. An API-key child gets one more level, its credential's own
// directory under `claude-api/`, because the runtime writes that key's organization caches there (D372). Every segment
// rides the CAS's own path-segment rule.
//
// Every agent-sdk spawn starts in `<USER_RUNTIME_DIR>/spawn-cwd`, an empty directory the server owns: the runtime tells
// the model its working directory and whether it is a git repository or worktree, so a spawn in the server's own cwd
// would hand a roleplay model the install path and repository state. One fixed path keeps that reminder's bytes stable
// across turns, so it caches. The segment cannot collide with an owner's: a TypeID never holds a hyphen.

import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ClaudeRuntimeScope } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import type { UserRuntimeDirs } from "./contract.ts";

/** A TypeID (`user_…`, `user_credential_…`) is `[a-z0-9_]+`; anything else could escape the root and is refused before
 *  a path is built. */
const PATH_SEGMENT = /^[a-z0-9_]+$/;
const SPAWN_CWD_SEGMENT = "spawn-cwd";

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
  return {
    dirFor: (ownerId, scope): string => {
      const dir = pathOf(ownerId, scope);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
    remove: (ownerId, scope): void => {
      rmSync(pathOf(ownerId, scope), { recursive: true, force: true });
    },
    spawnCwd: (): string => {
      const dir = join(base, SPAWN_CWD_SEGMENT);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
  };
}
