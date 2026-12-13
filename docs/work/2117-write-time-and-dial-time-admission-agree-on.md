---
kind: decision
status: open
updated: 2026-12-13
priority: P3
challenge: SS
scores: 2,2,3,1,1
override: SS
area: security
plan: authorization-and-visibility
---

# Write-time and dial-time admission agree on a private IP literal issuer

## What

Write-time admission in packages/server/src/infra/network/egress.ts ignores the allowlist for a private IP literal, so a literal issuer on its own port is refused when written but admitted when dialled. Rule which side changes, then make both gates use one rule.

## Why

Two gates that disagree make the write refusal misleading. It fails closed today, so this is consistency, not exposure.

## Done when

The owner rules which gate changes, both gates read one admission function, and a test covers a private IP literal issuer on a non-default port at both gates.

## Evidence

Owner ruling (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): the deployment's private-endpoint allowlist admits a private IP literal at both write and dial time. Both gates use that one rule.
