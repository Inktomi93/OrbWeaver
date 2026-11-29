---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: client
lane: claude-b
plan: unwired-code
---

# Owner calls from the judge pass: export notes, rule edit stamps, sortable admin users and the small deletes

## What

Owner rulings on the unread fields the judge pass left for the owner: export notes (portableExportNoteSchema, portableExportReportSchema.notes) reach the zip but the export never tells the user; automation_rules.updated_at is written and never shown; users.updated_at is written and never read; TableColumn.sortable is supported by the @orb/ui table but no product table sorts; motionSummary.dirtyAnimationFlags and the seed game title argument have no reader in snap or the skills; startChatSchema inputs the client never sends and NotFoundIdRefOf.id are unverified.

## Why

Collected data the app never shows is a product item, and an unread column or knob is dead weight.

## Done when

The export dialog says how many notes the archive holds and lists them as import notes are listed; the rule list shows when each rule was edited through stampWhen; users.updated_at is dropped (migration generated on main); the admin users list sorts by its columns through TableColumn.sortable; dirtyAnimationFlags and the seed title argument are removed; each startChatSchema input and NotFoundIdRefOf.id is confirmed unread on the tree and removed, or kept with its reader named; CTs cover the dialog, the stamp and the sort.

## Evidence

Filled at landing: what ran and where its output is.
