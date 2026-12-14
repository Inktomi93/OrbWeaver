// The areas the folder-level dependency checks cover. Each path is a folder regex as dependency-cruiser's folder scope
// reads it: repository-relative, no trailing slash. An area joins a list only when its check is at zero.

/** The areas a folder import cycle is refused in, one rule each. A folder cycle names no owner for the shared half. */
export const CYCLE_AREAS = {
  kit: "^packages/kit/src",
  inference: "^packages/inference/src",
  ui: "^packages/ui/src",
  workbench: "^packages/workbench/src",
  "plugin-toolchain": "^packages/plugin-toolchain/src",
  "default-content": "^packages/default-content/src",
  "server-primitives": "^packages/server/src/primitives",
  "server-foundation": "^packages/server/src/foundation",
  "server-infra": "^packages/server/src/infra",
  "server-ports": "^packages/server/src/ports",
  "server-transport": "^packages/server/src/transport",
  "server-entry": "^packages/server/src/entry",
  "server-layers": "^packages/server/src/[^/]+$",
} as const satisfies Readonly<Record<string, string>>;

/** The ruled levels where a folder depends only on folders at least as stable as itself: the children of each root. */
export const INSTABILITY_LEVELS = {
  "server-layers": "^packages/server/src/[^/]+$",
  "server-domains": "^packages/server/src/domain/[^/]+$",
} as const satisfies Readonly<Record<string, string>>;
