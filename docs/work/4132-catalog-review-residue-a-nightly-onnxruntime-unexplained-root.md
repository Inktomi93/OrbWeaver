---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,2,1,1,2
area: tooling
---

# Catalog review residue: a nightly onnxruntime, unexplained root deps and supply-chain comment rot

## What

onnxruntime-web resolves to a dev nightly through @huggingface/transformers; @electric-sql/pglite, gel, mysql2 and @cloudflare/workers-types are root dependencies nothing imports with no comment saying why; the supply-chain delay comment in pnpm-workspace.yaml sits away from minimumReleaseAge and carries history.

## Why

A nightly and unexplained dependencies widen the supply chain with no stated reason.

## Done when

onnxruntime-web is overridden to a release or the nightly's reason is recorded; each of the four root deps is removed or carries a one-line reason; the comment sits on the setting it explains and states only the rule.

## Evidence

Filled at landing: what ran and where its output is.
