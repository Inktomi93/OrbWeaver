---
kind: bug
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: plugins
lane: wt/agent-a9f2dcdb9c0293c9e
plan: unwired-code
---

# The plugin trigger-plane cascade bound is reached for stamped writes or removed

## What

Now that plugin ops stamp the invoking automation depth, the plugin trigger plane's own cascade bound cannot fire for a stamped write, so its branch is unreachable for those writes.

## Why

An unreachable bound reads as protection that is not there, or hides a path that still needs it.

## Done when

The bound either covers a write path that still reaches it, with a test, or is deleted with its comment, and the depth cap stays the one cascade limit for stamped writes.

## Evidence

Filled at landing: what ran and where its output is.
