---
kind: work
status: open
updated: 2026-11-29
priority: P2
challenge: B
area: sessions
plan: buddy
---

# Each account records the issuer of its sign-in subject

## What

Store the issuer beside each account's SSO subject when the account is bound, so a backup's identity match and any other subject comparison use the account's own issuer, not the box's current sign-in config.

## Why

The buddy restore review found two gaps from deriving the issuer from config: a box that switches identity providers relabels old subjects under the new issuer, and under signed forward-header a request with no token stores its unsigned uid as a subject under the token issuer.

## Done when

A migration adds the issuer, binding writes it, the restore match reads it, and tests show an issuer switch and an unsigned forward-header uid each refused, reviewed by `security-builder`. First check whether signed forward-header should accept a request with no token at all, and fix that path if it should not.

## Evidence

Filled at landing: what ran and where its output is.
