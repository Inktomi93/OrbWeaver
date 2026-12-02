---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 2,2,2,1,2
area: db
lane: buddy-persistence
plan: buddy
---

# Buddy migration replay and rebuild stamp gaps

## What

No replay test pins 0041's users rebuild for an SSO account, and six table rebuilds in 0037, 0038, 0040 and 0041 keep the stored wall-clock default that `.claude/rules/db.md` rule 9 says a rebuild drops.

## Why

A rebuild regression would lose an SSO user's identity unnoticed, and the kept defaults contradict the house rule.

## Done when

A replay test proves an SSO account keeps its subject through 0041 with a NULL issuer; the six stamp columns follow rule 9 in a forward migration.

## Evidence

Filled at landing: what ran and where its output is.
