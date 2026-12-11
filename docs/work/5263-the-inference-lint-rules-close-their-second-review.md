---
kind: tooling
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a27ae22252c572ab4
plan: model-facts
---

# The inference lint rules close their second-review holes

## What

From the hardening-train review `reports/code-reviewer/2026-12-11-hard-train.md` F2-F6 (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). `orb/no-unbounded-reply-read` misses a destructured `tee`, a destructured `body` and `pipeTo`; `orb/no-raw-injected-fetch` misses a sender whose first parameter is `URL`; `orb/no-hand-built-scrub` misses scrubbed text held in a `const` and then templated; `orb/vocabulary-literal` does not judge the `in` operator; the step-table whole-path check misses a returned ternary of sends and a promise assigned to a `let` later.

## Why

Each sibling shape lets the class its rule exists for back in without a lint error.

## Done when

- [ ] Each shape has a rule test red before the fix, and every rule stays at zero.

## Evidence

Filled at landing: what ran and where its output is.
