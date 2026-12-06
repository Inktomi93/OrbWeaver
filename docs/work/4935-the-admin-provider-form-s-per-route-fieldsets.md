---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,0,1,1
area: client
plan: model-facts
---

# The admin provider form's per-route fieldsets show their boundary and name their controls once

## What

From the batch-2 UX review (`reports/ux-reviewer/2026-12-06-batch2-model-facts.md`, F9 and F10): the per-route fieldsets in the admin provider dialog have no visible boundary and their controls repeat the same names (`packages/client/src/features/user-admin/components/admin-provider-dialog.tsx:316-322`); route names render as raw ids such as `openai-compat` and `chat-completions` (`packages/contracts/src/inference/route-key.ts:56`, `packages/client/src/features/preset/lib/effective-knobs.ts:228`).

## Why

An admin cannot tell which route a control belongs to, and the raw ids mean nothing to a user.

## Done when

Each route fieldset has a visible boundary and a legend in plain words; control names are unique per route for assistive tech; every user-facing route label reads from one plain-words name table; a CT pins the two-route form.

## Evidence

Filled at landing: what ran and where its output is.
