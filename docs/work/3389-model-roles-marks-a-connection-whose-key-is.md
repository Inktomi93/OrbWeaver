---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,2,1,2,1
area: client
plan: connection-setup-polish
---

# Model roles marks a connection whose key is revoked

## What

The Chat picker offers a revoked-key connection as a normal option; binding it reads unavailable straight after.

## Why

The user can pick a connection the page already knows cannot run.

## Done when

The picker shows such a row disabled with the revocation reason.

## Evidence

Filled at landing: what ran and where its output is.
