---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: S
scores: 1,2,3,1,0
override: S
area: security
plan: unwired-code
---

# The CSRF exemption table's rulings have a product reader or a law line

## What

Give `CsrfExemptRoute.ruling` (`packages/server/src/entry/auth/csrf-exemptions.ts`) a product reader, such as the exempt route's registration recording which ruling exempts it, or a law line in `Spine-Identity-and-Auth.md` that rules the table a deliberate cite table. Route to security-builder.

## Why

Only a test reads it; under the test-only rule the missing production use is found first, and this is CSRF code.

## Done when

A product reader exists with a test, or the law line rules the table deliberate and the graph credits it; a security-builder reviewed the change.

## Evidence

Filled at landing: what ran and where its output is.
