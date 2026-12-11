---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: model-facts
---

# The inference lint rules close their known holes

## What

From the rules-train review `reports/code-reviewer/2026-12-11-rules-train.md` F4-F8 (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). `orb/vocabulary-literal` misses a member passed to `Set.has`, `indexOf`, `includes` or used as an element-access key (`roles/backends.ts:106,108`). `orb/no-raw-injected-fetch` misses a narrower-typed fetch, `.call`/`Reflect.apply`, and `catalog/detect.ts:85` outside its scope. `orb/no-hand-built-scrub` misses a template wrapping `scrubbedText` and refuses a fixed-text cause. The step table accepts a catch that rethrows raw in one branch, skips a promise returned from a variable, and lists task paths by hand. `orb/no-unbounded-reply-read` cannot see a body drained through `res.body`.

## Why

Each hole lets the defect class the rule exists for back in without a lint error.

## Done when

- [ ] Each hole has a rule test that is red before the fix, the fixed rules stay at zero, and the fixed-text cause is admitted.
- [ ] Task paths come from the backends' wiring, so a new path must answer the table.

## Evidence

Filled at landing: what ran and where its output is.
