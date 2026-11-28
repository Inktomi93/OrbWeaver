---
kind: tooling
status: open
updated: 2026-11-28
priority: P2
challenge: A
area: tooling
plan: unwired-code
---

# The unwired tool resolves member keys in one place and catches variable-held senders

## What

The outside unwired review on branch claude/intelligent-mayer-c6zd27 found removed-keys misses a sender held in a variable (const input = { gone: 1 } as const; mutate(input)) because key-resolver.ts resolves the key to the literal's own symbol, and that key-resolver.ts is not the one place it claims: graph/resolve.ts is a second origin engine, and union-slots, keys, params, optional-pairs, trial and literal-hits each match names to members on their own.

## Why

Two engines that each claim to be the one way disagree silently, and the removed-keys miss lets a removed key's live sender pass the check.

## Done when

removed-keys catches variable-held and as-const senders with a red-first fixture each; every verb resolves a name to a member through one resolver, with the bypasses in keys, params, optional-pairs, trial, union-slots and literal-hits removed; whole-tree graph and removed-keys runs report no new rows from the change.

## Evidence

Filled at landing: what ran and where its output is.
