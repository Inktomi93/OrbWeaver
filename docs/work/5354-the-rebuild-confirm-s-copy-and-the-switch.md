---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: inference-flow
---

# The rebuild confirm's copy and the switch layout read cleanly

## What

Connection editor rebuild-confirm residuals from `reports/ux-reviewer/2026-12-12-cn15-connection-editor.md` (lane worktree of cn15): one refusal renders two ways (`reindex-confirm.tsx` against `connection-editor-refusal.tsx`); the confirm copy starts a sentence lowercase, runs seven sentences, says what changed cannot be named right after a width edit, and swaps to generic copy while the dialog fades out; the background switch jumps 48 px when its write lands, on desktop and phone.

## Why

The confirm is the one place the user decides whether to rebuild the index, and its words and layout shift under them.

## Done when

One refusal component; confirm copy in sentence case, four sentences or fewer, naming the change in every edit kind, stable through the close; and no layout shift on the switch's write in a CT measured on desktop and phone.

## Evidence

Filled at landing: what ran and where its output is.
