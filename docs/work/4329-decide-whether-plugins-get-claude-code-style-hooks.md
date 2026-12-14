---
kind: decision
status: blocked
updated: 2026-12-14
priority: P3
challenge: SSS
scores: 0,3,0,0,0
override: SSS
area: plugins
blocked: owner
---

# Decide whether plugins get Claude Code style hooks on chat tool calls

## What

Draft a design for plugins intercepting chat tool calls with the Claude Code hook decision shape: allow, deny or ask, a rewritten input, and added context. Cover the consent and grant model, ordering across plugins and the sandbox cost, then put it to the owner as a ruling.

## Why

The comparison with Claude Code's hook events found that its decision shape is a clean model for plugin interception, which our plugin system has no equivalent for. It is a plugin-system direction, so the owner rules it.

## Done when

A design under `docs/plans/` with the options, a recommendation and the security note is put to the owner, and the ruling is recorded as a D-ledger entry or a closed item.

## Evidence

Filled at landing: what ran and where its output is.
