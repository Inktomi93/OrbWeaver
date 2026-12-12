---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 0,1,0,1,0
area: security
plan: typed-enforcers
---

# orb/unbracketed-host-judgement follows a host assigned by destructuring

## What

The rule header says it follows every later assignment and any destructured `hostname`, but `let host = ""; ({ hostname: host } = url); parseIp(host);` passes: the destructured-key check reads only declarations. Follow the assignment pattern, or narrow the header to what the rule sees. Source: `reports/code-reviewer/2026-12-11-cn15-leg3-review.md` F1.

## Why

The header promises coverage the rule does not have.

## Done when

A planted destructuring-assignment case is refused, or the header names the shape as unfollowed.

## Evidence

Filled at landing: what ran and where its output is.
