---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: A
scores: 2,2,2,2,2
area: plugins
---

# TypeScript moves to the 7.1 release candidate for the checker and the plugin toolchain

## What

Three TypeScript pins differ. `@typescript/native` (`pnpm-workspace.yaml`) is `npm:typescript@7.1.0-beta`, the compiler `pnpm typecheck` and the checker tooling run, and the dependency-cruiser override points at the same beta; npm's `rc` tag is now `7.1.1-rc`. `@orb/plugin-toolchain` depends on `typescript` `^6.0.3` as the runtime compiler that builds and checks every plugin, the buddy's `check` command included. The workspace `typescript` stays `npm:@typescript/typescript6@6.0.2`, the compatibility build typescript-eslint needs. Move the native compiler and the dependency-cruiser override to the 7.1 release candidate, then to 7.1 final when it ships, and move the plugin toolchain onto 7.1 with its compiler host, overlay file source and author templates.

## Why

Owner asked for the actual TypeScript pins against the 7.1 release candidate; the checker tooling uses the 7.1 API, so a beta pin past its candidate drifts from what ships. Lands after the model-facts plan closes.

## Done when

`@typescript/native` and the dependency-cruiser override sit on the 7.1 candidate or final; `pnpm typecheck`, `pnpm depcruise` and the checker tooling tests pass; the plugin toolchain runs on 7.1 with its suites, the showcase plugin builds and the buddy check command passing; the TS6 compatibility build stays until typescript-eslint supports 7.

## Evidence

Filled at landing: what ran and where its output is.
