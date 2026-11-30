---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# A refused workbench command tells the buddy why and what to do next

## What

When the host refuses a workbench command (exit `HOST_REFUSED_EXIT`), print a structured reason to the model: which grant was missing or which request field was malformed, and whether asking the user for the grant is the way forward. The model never retries a refused command blindly.

## Why

Claude Code's PermissionDenied hook tells the model whether it may retry. Today our refusal is the exit code, so the model guesses or loops on a refusal it cannot fix by itself.

## Done when

Each refusal cause maps to one typed reason in a `Record`, so a new cause fails `tsc`. The refusal text names the grant, and never names a secret or a host path outside `/work`. A test plants each cause and asserts its reason.

## Evidence

Filled at landing: what ran and where its output is.
