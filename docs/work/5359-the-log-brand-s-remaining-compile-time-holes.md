---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: security
plan: typed-enforcers
---

# The log brand's remaining compile-time holes close

## What

Four holes from `reports/security/2026-12-12-sl25-5347-review.md`, none with a live site: a scrubbed value carrying extra fields, an opaque `{}` or `object` value, and unjudged keys pass a log line (F1 to F3); runner events carry raw model, tool and refusal words into the capture spill, admin debug route and bug report (Q5); span events take plain strings (F5); `OwnPart` admits `SessionToken`, and reply-parsed ids are unbounded (F4).

## Why

The brand's guarantee is that raw provider text fails to compile; these shapes still compile.

## Done when

Each shape is refused by a `scrubbed.test-d.ts` case red on the old types, runner events and span attributes take own or scrubbed values, and the real tree compiles.

## Evidence

Filled at landing: what ran and where its output is.
