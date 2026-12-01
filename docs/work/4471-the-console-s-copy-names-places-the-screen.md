---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,2
area: client
lane: den-copy-and-rows
plan: buddy
---

# The console's copy names places the screen does not label

## What

`/build: open the Workshop` (`packages/client/src/features/buddy/lib/buddy-copy.ts:118,132`) lands on a tab labelled `Changes` (`:213`), and Workshop labels nothing on screen (also `fork-copy.ts:32`); `/inbox` and `Have a look in your inbox` (`:120,:496`) name a place with no label — the list shows `Review …` rows; and one verb is spelled `New` (list), `Start a session` (content) and `/new` (command). Rule 10 of `UI-Architecture-and-Layout.md` (:314) is one word per concept.

## Why

A command that names a different place than the one it opens sends people looking for a screen that does not exist — the same failure as a plugin you cannot find.

## Done when

Each command's words match the label of the surface it opens, one verb names creating a session everywhere, and a CT asserts the command's text against the destination's own label.

## Evidence

Filled at landing: what ran and where its output is.
