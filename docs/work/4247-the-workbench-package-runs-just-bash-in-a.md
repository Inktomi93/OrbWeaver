---
kind: work
status: doing
updated: 2026-11-29
priority: P2
challenge: S
area: buddy
lane: claude-b
plan: buddy
---

# The workbench package runs just-bash in a Worker with the buddy's tools and custom command seam

## What

Build `@orb/workbench`, server-only, depending on contracts, kit and plugin-toolchain: just-bash in a `node:worker_threads` Worker with resource limits and a deadline, javascript, python and sqlite3 off, no network; a MountableFs with InMemoryFs /work under a byte cap and read-only /sdk and /skills; the `bash`, `write` and `edit` tools; the custom command seam whose host commands cross the Worker's message port and re-check a principal's grants; the `js` command through the plugin snippet runner; and the toolchain's file-source seam so check compiles /work in memory.

## Why

Stage 1 of the buddy plan builds on this runtime, and the design in `docs/plans/buddy/design.md` ("The bash runtime", "The workspace") fixes its shape.

## Done when

The package exists with its manifest and dependency rules, a Worker runs a bash script over a seeded /work and returns the changed files, a host custom command round-trips with a grant re-check that refuses a missing grant, `js` runs in the plugin guest with no network or host bridge, check compiles a /work plugin against the SDK, and tests through the package door prove each, including the byte cap, the deadline and the turned-off interpreters.

## Evidence

Filled at landing: what ran and where its output is.
