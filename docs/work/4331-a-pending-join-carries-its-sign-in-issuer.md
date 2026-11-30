---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: sessions
---

# A pending join carries its sign-in issuer

## What

Record the subject's issuer on the pending-join row when the sign-in is held, and bind that issuer when the join completes, instead of the issuer configured at completion.

## Why

Item 4311 stores each subject with its issuer. A pending-join row still carries none, so an identity provider switch inside the pending window labels the held subject with the new provider's issuer.

## Done when

A pending join completed after an issuer switch binds the original issuer, or is refused, red-first through the sessions door, with a `security-builder` review.

## Evidence

Filled at landing: what ran and where its output is.
