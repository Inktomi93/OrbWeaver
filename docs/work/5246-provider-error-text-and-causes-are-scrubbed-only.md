---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,2,1,1
area: tooling
plan: model-facts
---

# Provider error text and causes are scrubbed only through the shared helpers

## What

Owner request as in the sibling capped-reader item (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Refuse a hand-built scrub, `sanitizeApiError` wrapped around `redactSecretsFromText`, and a `new Error` built from scrubbed text used as a cause, outside `packages/inference/src/backends/http/sanitize.ts`; the fix is `scrubbedText` or `scrubbedCause`.

## Why

The hand-built pair recurred at about a dozen sites, and one plain `new Error` cause dropped the system code the health reader needs, so probe health misread our own broken request as unreachable.

## Done when

- [ ] The rule is on at zero with a rule test for each refused shape.
- [ ] No hand-built scrub remains, and the http and connection suites are green.

## Evidence

Filled at landing: what ran and where its output is.
