---
kind: tooling
status: doing
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: security
lane: wt/agent-a0ba3a819406e8c06
plan: typed-enforcers
---

# orb/unbracketed-host-judgement follows a host into a helper's parameter

## What

The rule traces `const` bindings within a file, not function parameters, so `f(url.hostname)` where `f` calls `parseIp(param)` passes; it also misses `const { hostname } = url` and a `let` host (cn15 security review P3-1, `reports/security/2026-12-11-cn15-review.md`). Close every shape in the rule or with a branded host type that only `unbracketHost` mints. Source: `reports/lanes/2026-12-11-cn15-connection-p2s.md` draft 2.

## Why

That shape reopens the bracketed-host defect class the rule exists to stop.

## Done when

Planted helper-parameter, destructured and `let` cases are each refused, and the real tree stays at zero.

## Evidence

Filled at landing: what ran and where its output is.
