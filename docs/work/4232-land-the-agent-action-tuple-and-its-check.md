---
kind: work
status: open
updated: 2026-11-28
priority: P2
challenge: B
area: identity
plan: buddy
---

# Land the agent action tuple and its check with the buddy's grant re-check

## What

D60's six-action agent ceiling (speak, tool-propose, workspace-write, build, test-run, propose) and the closed canAgent check are ruled in the D60 amendment but not built, because nothing acts as an agent yet and an export with no production caller fails knip:prod.

## Why

The buddy's custom commands re-check its principal's grants before acting; that re-check is the first real caller, so the tuple lands with it.

## Done when

AGENT_ACTIONS is one tuple with a mapped Record so a new action fails tsc, canAgent is closed over it, the buddy's custom-command grant re-check calls it, and a red-first test refuses an action outside a buddy's grants.

## Evidence

Filled at landing: what ran and where its output is.
