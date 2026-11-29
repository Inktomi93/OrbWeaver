---
kind: work
status: open
updated: 2026-11-29
priority: P2
challenge: B
area: buddy
plan: buddy
---

# A buddy backup restores into its owner's account on a rebuilt box

## What

Match a buddy backup's owner by the account's login identity (SSO subject, or local username) when the account id differs, so a user's own backup restores on a rebuilt or new box.

## Why

Owner ruling: account ids are random per install, so id equality refuses a user's own backup after a rebuild; another person's buddy must still be refused.

## Done when

Restore tests through the library restore door: a same-identity account with a new id restores the buddy, a different identity is refused with `buddy_backup_foreign_owner`, and nothing is written on refusal. Reviewed by `security-builder`.

## Evidence

Filled at landing: what ran and where its output is.
