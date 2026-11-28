---
kind: tooling
status: open
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
---

# The board CLI and orb-board answer the orchestrator's everyday questions without shell plumbing

## What

From a transcript review of doc CLI use, the orchestrator wraps show, item, land and overview in awk, rg, ls and git plumbing, and has no analysis view. Missing: show --brief and show --sections; parseable mint and land output; no drift dump after land and item; id ranges in overview and search; --evidence resolving git refs; item --check as a dry run of the text rules with fix hints; a duplicate warning at mint; path <id>; stats (counts by status and priority, plan, challenge and lane, the unranked count, oldest open P1 and P2, item age and landings per day from git history); next (open, unblocked, ranked items in plan order and priority); drift --summary.

## Why

Owner request: the board tooling should carry every convenience the orchestrator needs; each missing verb costs tool rounds and retry loops.

## Done when

Each verb or flag exists in the doc CLI with a test that a planted break turns red, orb-board exposes each one as a tool or a pane view, the orchestrator skill's Work board table lists them, and pnpm test:tools tests/tooling/doc passes.

## Evidence

Filled at landing: what ran and where its output is.
