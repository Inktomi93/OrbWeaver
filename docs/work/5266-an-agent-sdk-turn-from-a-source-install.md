---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# An agent-sdk turn from a source install carries no repository context

## What

From the 0150 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). The agent-sdk runtime now spawns in a neutral `spawn-cwd` under the user runtime dir, but on a source install launched from a clone the data dir sits inside the repository, so the runtime still finds the repository above it and adds worktree and `git stash` lines to every roleplay turn; `GIT_CEILING_DIRECTORIES` does not stop it. Place the spawn directory outside any repository on every install kind, or find the runtime switch that omits repository context.

## Why

Host repository details and coding-agent instructions should never reach a roleplay model; the shipped image is clean, a source install is not.

## Done when

- [ ] A captured agent-sdk body from a source install holds no repository path, worktree or git line, proven by a test or capture.

## Evidence

Filled at landing: what ran and where its output is.
