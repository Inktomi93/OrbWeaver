---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,2
area: contracts
plan: model-facts
---

# Contracts restates inference vocabulary under second names

## What

From the alias audit report, contracts door: `WireCaptureSink` in the inference contract restates `wireCaptureSchema` from `@orb/contracts/debug` (which types `wire` as a string), with a false reason in `packages/contracts/src/inference/build-step.ts`; `@orb/contracts/inference` and `@orb/contracts/preset` both export `EffortLevel` and `EFFORT_LEVELS` for different sets; `THINKING_DISPLAYS` aliases `REASONING_DISPLAY_MODES`, `connectionExtrasSchema` aliases `jsonObjectSchema`, `PROMPT_CACHE_MIN_DEPTH_CEIL` aliases `PROMPT_CACHE_DEPTH_CEIL`, and `sameKeys` is declared in contracts, inference and client. One commit, a codemod where wide.

## Why

Decision 14 bans an alias and AGENTS.md wants one name per concept; a reader picks the wrong effort set by subpath.

## Done when

`wireCaptureSchema.wire` is `wireSchema` and the sink derives from it, the preset effort pair has its own name with no import renames, the three aliases are gone, `sameKeys` is exported once, and typecheck for every program passes.

## Evidence

Filled at landing: what ran and where its output is.
