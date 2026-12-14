---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,0
area: tooling
lane: wt/agent-a402e6d79b433b8d6
---

# Rulings in the client and db rules with no checker get one

## What

The ESLint audit found rulings no checker holds (deja:97933d8c-900f-4f62-977c-25fff656bf66; `reports/scout/2026-12-14-eslint-c-d.md`). Add a check for each, red first:

- `.claude/rules/ui-and-client.md`: `.then(fn, fn)` with a void handler swallows a rejection; a syntax-only rule refuses the two-function form.
- the same file: never wrap a disabled trigger in the tooltip primitive.
- the same file: no `data-focused:*` outside `Field.Root`, as a restricted-class pattern.
- the same file: a new `EventSource` only at its named home.
- `.claude/rules/db.md`: no non-negative CHECK on a stats counter column, as a schema test over the generated SQL.
- the same file's dev observers: a test that every dev observer registers on `window.__orb`.

## Why

A ruling stated in the rules with no checker holds only while every author remembers it.

## Done when

Each listed ruling names its checker in the rule file by the cite grammar, and each checker refuses a planted breach.

## Evidence

Filled at landing: what ran and where its output is.
