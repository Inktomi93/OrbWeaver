---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,2,1,1,0
area: tooling
plan: package-and-domain-layering
---

# A minimal codemod manifest drops its declared fs capability

## What

Under codemod 2.2.1 a `codemod.yaml` holding only the engine line and `capabilities: ["fs"]` applied the engine but ignored the capability, while a complete manifest honoured both (a probe by the codemod-guide lane). Find which manifest fields the runner needs before it reads `capabilities`, and state the rule in the codemod skill, `.claude/skills/codemod/SKILL.md` or its reference.

## Why

A codemod that writes a file with a manifest the runner reads only in part fails at run time with a capability error, though its manifest declares the capability.

## Done when

The codemod skill names the manifest fields the runner needs to read `capabilities`, with the probe that shows it, and every `codemod.yaml` under `tooling/src/codemods/` meets that rule.

## Evidence

Filled at landing: what ran and where its output is.
