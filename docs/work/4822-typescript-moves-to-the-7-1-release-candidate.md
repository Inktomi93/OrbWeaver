---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: A
scores: 2,2,2,2,2
area: plugins
plan: major-dep-upgrades
---

# TypeScript moves to the 7.1 release candidate for the checker and the plugin toolchain

## What

Three TypeScript pins differ. `@typescript/native` (`pnpm-workspace.yaml`) is `npm:typescript@7.1.0-beta`, the compiler `pnpm typecheck` and the checker tooling run, and the dependency-cruiser override points at the same beta; npm's `rc` tag is now `7.1.1-rc`, and dependency-cruiser 18.8 and later support the 7.1 native compiler in a stable release. `@orb/plugin-toolchain` depends on `typescript` `^6.0.3` as the runtime compiler that builds and checks every plugin, the buddy's `check` command included. The workspace `typescript` stays `npm:@typescript/typescript6@6.0.2`, the compatibility build typescript-eslint needs. Move the native compiler and the dependency-cruiser override to the 7.1 release candidate, then to 7.1 final when it ships, and move the plugin toolchain onto 7.1 with its compiler host, overlay file source and author templates. The tooling already runs the 7.1 API shape (`sync`, `ast`, `createSnapshot`, batched requests), so the port is what the candidate breaks against the beta, measured by bumping the pin and running `pnpm typecheck` and the API-reading tooling suites, plus a diff of the package's `dist/api` between the two. Fix each new `tsc` error at its type, never by suppression. Pin `lib` and `target` to the stable `es2026` instead of `esnext` where the program allows it, and replace hand-rolled get-or-set on a `Map` with `getOrInsert` or `getOrInsertComputed` where every runtime target supports it. typescript-eslint 8.73 added `projectService.EXPERIMENTAL_backend`, which runs the 7.1 native parser over IPC: trial it on the type-aware lint once the native compiler sits on the candidate, and record whether it can replace the TS6 compatibility build and what it costs in lint time and memory. Owner: the move to 7.1 is agreed; it is not a question.

## Why

The checker tooling uses the 7.1 API, so a beta pin past its candidate drifts from what ships, and the owner wants the type-aware lint on the native compiler instead of the TS6 compatibility build. typescript-eslint's IPC backend presents tsgo through classic `ts.Program`, `ts.TypeChecker` and `ts.Node` facades. Of the checker members the house rules in `tooling/src/eslint/` call, only `getRootSymbols` is on its unsupported list, and `raw-id.ts` calls it, so that rule throws on the backend until it reads root symbols another way. The backend's syntax tree differs in places the house rules read: an optional mark is a `postfixToken` rather than a `questionToken` (`required-signal.ts`, `closed-vocabulary.ts`, `closed-vocabulary-fixes.ts`), and an `implements` element is a `TypeReference` rather than an `ExpressionWithTypeArguments` (`inline-union.ts`, `ui-native-contracts.ts`). The upstream measurement puts heavy type-aware rule sets at up to about twice the classic memory, against the per-run memory bar.

## Done when

`@typescript/native` and the dependency-cruiser override sit on the 7.1 candidate or final; `pnpm typecheck`, `pnpm depcruise` and the checker tooling tests pass; the plugin toolchain runs on 7.1 with its suites, the showcase plugin builds and the buddy check command passing. The house ESLint rule tests run with `TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND=tsgo`; `raw-id.ts` no longer calls `getRootSymbols`; the optional-mark and `implements` readers return the same verdicts on both backends, with a case for each; `pnpm lint:eslint:parts` passes on the backend within the per-run memory bar, and the TS6 compatibility build is removed, or kept with the blocking rule or measurement named.

## Evidence

IPC backend trial, typescript-eslint 8.75 with `TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND=tsgo` on the `7.1.0-beta` native compiler, run on main `e2863b5a2f`:

- The scope manager has no `es2026.*` lib table, and tsgo reports our `esnext.collection` as `es2026.collection`, so every file fails to parse until `parserOptions.lib` names the libs as `tsconfig.base.json` spells them.
- With that, `packages/server/src/domain/connection` lints clean on both backends; classic took 101 s at 2.39 GB peak, tsgo 129 s at 1.27 GB peak, single process, under box load.
- A planted file reports the same findings on both backends, including `orb/prefer-to-sorted` and the typescript-eslint type rules.
- All of `packages/server` on tsgo stops on `TypeChecker#getRootSymbols is not available on the tsgo API` from `tooling/src/eslint/raw-id.ts`, at 1.41 GB peak.
- External: auvred's bridging study (github.com/auvred/hybrid-type-aware-linting-performance) measures synchronous IPC, the transport this backend uses, as too slow to be practical and FFI sync as the workable bridge; oxlint's native type-aware engines (tsgolint, tsrs) are far faster but give JS plugins no type information, so the house type-aware rules cannot run there.

RC port, branch `wt/agent-a4d74c487fa2bfbb1` (lane report `reports/lanes/2026-12-12-cb-ts71.md`):

- `@typescript/native` and the dependency-cruiser extension share one catalog anchor in `pnpm-workspace.yaml`; the lockfile moves beta to rc only.
- The API change is additive for every member the house imports. The `type` field on `PropertySignatureDeclaration` and three siblings became optional, with read sites fixed in unwired. The RC compiler no longer traps SIGTERM or SIGINT, so `compiler-watch.ts` takes a clean close from an explicit close mark and names an outside SIGTERM as a death.
- The strict distributive check raises one error, in the codemod 2.2.1 `ast-grep.d.ts`, fixed at its type in `patches/codemod@2.2.1.patch`.
- The es2026 lib stays refused: the TS6 build that typescript-eslint loads has no es2026 lib. `Map.getOrInsert` runs on Node-only sites under the new `orb/prefer-get-or-insert` rule; client-reachable sites stay off it under `orb/browser-support`.
- The 7.0.x codemod pin stays: on 7.1.1-rc `typeOf` returns undefined for every name it types on 7.0.2.
- Beta to rc, opening `packages/server` and typing its identifiers in batches: the cold batch fell from 11.4 s to 7.3 s, the compiler peak from 3.1 GiB to 2.0 GiB, and the program open time did not move.
