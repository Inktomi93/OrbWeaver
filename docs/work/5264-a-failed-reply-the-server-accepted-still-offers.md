---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: chat
plan: model-facts
---

# A failed reply the server accepted still offers a manual Retry

## What

From the hardening-train review (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). A non-JSON or torn 2xx reply is now a final `unknown` error so nothing retries it automatically, but the composer's Retry button (`packages/client/src/features/chat/components/composer-reply-failure-line.tsx:110`) also reads that flag and disappears. Decide with a ux review whether a user-chosen Retry stays offered for a failure the server accepted, separating automatic retry from the manual button.

## Why

Final was ruled to stop automatic resends of a possibly billed request; the user choosing to try again is a different act, and losing the button leaves the reader with no next step.

## Done when

- [ ] The failure line offers the reader a next step for a final accepted-request failure, chosen with a ux review, and the automatic retry still never resends it, proven by a CT and a composed-root test.

## Evidence

Filled at landing: what ran and where its output is.
