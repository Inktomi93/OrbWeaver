---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: plugins
lane: claude-b
plan: unwired-code
---

# The QuickJS rejection tracker survives a guest that stops just short of the memory wall

## What

From the QuickJS security review: a guest that allocates up to just under the 48 MiB wall makes the rejection tracker (patch 0003) leak a reference, which aborts that plugin's own Worker at teardown.

## Why

Only that plugin's Worker dies, but the abort is a crash path the host did not choose, and the tracker's over-cap path has no test.

## Done when

The tracker releases its reference on that path (a wrapper patch or host-side release), a test drives a guest near the wall through a real plugin child and tears down cleanly, and the build image in scripts/build-quickjs-wasm.sh is pinned by digest.

## Evidence

Filled at landing: what ran and where its output is.
