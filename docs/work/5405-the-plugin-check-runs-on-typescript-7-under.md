---
kind: decision
status: blocked
updated: 2026-12-13
priority: P3
challenge: A
scores: 2,3,2,2,2
area: plugins
blocked: owner
plan: major-dep-upgrades
---

# The plugin check runs on TypeScript 7 under a ruled sandbox design

## What

The workbench `check` child (`packages/workbench/src/check-child.ts`) compiles a plugin through `@orb/plugin-toolchain`, which runs TypeScript 6 in-process. TypeScript 7 is a Go `tsc --api` child process, and the check child may not start one: it runs under `--permission` with only `--allow-fs-read` grants (`LOCKED_FLAGS` in `packages/workbench/src/sandbox-grants.ts`, whose header says the child holds no file write, network, child process, worker, addon, WASI or inspector right). Probe: `node --permission --allow-fs-read=*` constructing the 7.1.1-rc `API` throws ERR_ACCESS_DENIED ChildProcess; the same script without `--permission` spawns. Options: (a) grant `--allow-child-process` to the check child: model-steered code could then start any binary, and the Go compiler runs outside the Node permission model with the whole file system of the OS user; (b) the host owns the `tsc --api` process and the child sends it files through the 7.1 `fs` layer: the only option that keeps the child unprivileged, at the cost of a sandbox redesign and a compile path outside the child limits; (c) the experimental `@typescript/typescript-wasip1-wasm` build: WASI is also refused in the child (no `--allow-wasi`) and the package is experimental. Owner: "lets put a pin in that then".

## Why

The 4822 Done when names the toolchain on 7.1, the showcase build and the buddy check; none of them can move until a sandbox design is ruled.

## Done when

A ruled design (owner and security-builder) for where the TypeScript 7 compiler runs for a plugin check; the toolchain, its overlay file source and author templates run on 7.1 under it; the toolchain suites, the showcase build and the buddy check pass; the check child keeps no new right the ruling does not name.

## Evidence

Filled at landing: what ran and where its output is.
