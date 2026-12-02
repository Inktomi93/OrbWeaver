---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 3,3,1,2,2
area: client
lane: den-snap-assert
plan: buddy
---

# The Den's details pane can sit in skeletons with no familiar name after a hatch

## What

Right after a hatch the Den's content says `No session yet` and the list offers `Chat with your familiar`, while the details pane's Familiar tab is a stack of twelve grey skeleton bars and the familiar's name appears nowhere on the screen. Snapshot: run slot `reports/runs/snap/main-2128166-2026-12-01T19-57-02-689Z`, PNG `snaps/root.png` (1280x800, desktop, wide regime, zero console errors, `data-app-ready` reached). `den-fixes` proved it is a LATE settle — the pane mounts after the hatch — and replaced the skeleton rows with a named loading line in both guarded fallbacks, covered by two CTs (held read, released read). Still owed from the original Done-when: the snap-side assertion (a snap drive after a hatch fails on a skeleton with no name once `data-app-ready` is set). `tooling/src/snap/**` was outside that lane's boundary, so the CT proves the same read one layer down and the snap case remains.

## Why

A person who just hatched a familiar looks for its name and gets grey bars; the screenshot is what a user sees, so it is the surface to judge.

## Done when

The reproduced snapshot is explained and fixed: after a hatch the pane shows the familiar's name within the app-ready budget, or names its loading state in words instead of skeletons; a snap assertion reads the pane after a hatch and fails on a skeleton with no name once `data-app-ready` is set; the companion read's settle behaviour is stated in the failure message.

## Evidence

Filled at landing: what ran and where its output is.
