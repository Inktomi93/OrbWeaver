---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: S
scores: 2,2,2,1,1
override: S
area: security
plan: typed-enforcers
---

# One environment builder serves every inheriting spawn, and a lint refuses a spawn with no env

## What

Own the tunnel spawn so it takes its environment from the one builder. In `packages/server/src/infra/relay/quick-tunnel.ts`, `spawnQuickTunnel` stops calling `Tunnel.quick` and `use` from the `cloudflared` package and calls node's `spawn(executable, ['tunnel', '--url', origin, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() })`. The `childEnv` is the `RelayExecutionDeps.childEnv` already declared in `packages/server/src/infra/relay/contract.ts`; `tarExtractor` in `packages/server/src/infra/relay/binary.ts` passes it to its own spawn the same way, and `createOwnedRelayLauncher` in `packages/server/src/infra/relay/execution.ts` threads it into `spawnQuickTunnel`. Keep the banner reader, the process-exit kill and the stop grace unchanged, and read stdout and stderr from the child directly. The pinned binary is already found, hash-checked and returned by `createCloudflaredBinary(...).ensure()`, so the package supplies only a spawn wrapper that accepts no environment option and reads `VERBOSE` from the server's own environment. After the change nothing imports `cloudflared`: delete the dependency from `packages/server/package.json` and its catalog and postinstall-deny entries in `pnpm-workspace.yaml`. Give `spawnQuickTunnel` an injected `spawn` parameter with the node function as its default, so a test can read the options. `CHILD_ENV_SYNTAX` in `eslint.config.ts` now sees the launch, because it is a bare `spawn` with an inline `env`.

Open point: The ruling said use the package only to find the binary. The code finds the binary itself (`createCloudflaredBinary` in `packages/server/src/infra/relay/binary.ts` verifies the pin, and `use(executable)` only tells the package the path), so after owning the spawn the package has no remaining use. Default: delete the dependency. If the owner wants it kept for its `bin` path, the import stays and nothing else changes.

Codemod: none. One spawn site; hand-edit.

## Why

A spawn added tomorrow inherits whatever the process holds, and nothing fails. The tunnel child is the one server child the lint cannot see, because its launch hides behind a package call and the package takes no environment option; the boot scrub is its only guard.

## Done when

No file in `packages/server/src` launches a child without an inline `env` from the builder, with the packaged FFmpeg probe the one exempt launch, and `pnpm lint:eslint` enforces it with `CHILD_ENV_SYNTAX` unchanged. A test over the injected `spawn` shows the tunnel child's options carry `env` equal to `childEnv()` and omit a reserved name set on the parent, and that the argv is the quick-tunnel form. The banner-URL reader tests and `tests/server/entry/compose/share-graph.int.test.ts` still pass. `cloudflared` is out of the lockfile and the workspace catalog.

## Evidence

Filled at landing: what ran and where its output is.
