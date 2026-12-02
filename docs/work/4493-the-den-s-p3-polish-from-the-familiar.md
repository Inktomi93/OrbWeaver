---
kind: work
status: open
updated: 2026-12-02
priority: P3
challenge: B
scores: 2,1,1,2,2
area: client
plan: buddy
---

# The Den's P3 polish from the familiar UX review (F21-F25) never landed

## What

Commit `3d36ce133d` (Nov 30, "fix(buddy): the Den's P3 polish from the familiar UX review") never reached main; its worktree sat unmerged for two days. It is preserved as branch `preserve/den-p3-polish` in the main checkout — cherry-pick it, do not re-derive it. Its items: F21, the bond and context meters and the Workshop's token, worker and queue meters announce the readout they show (tier and unit) instead of a bare "n of max"; F22, the console's `/inbox` chip counts waiting drafts as the inbox summary and the rail do; F23, the kit's hurt rows open on a white or red flash frame, by animal, so the pet's hurt pose holds the row's last frame; F24, a reaction line drops the asterisks a model marks an action with, and the history toggle reads "Lines said (N)"; F25, a pixel tab declares no colour transition — its frame steps between fills and its ink steps with it, so the switch stays on the compositor. It conflicts today because the Den was restructured under it (`surfaces/den-surface.tsx` is gone; the console and perch were rebuilt by 4439/4469/4470/4473), so each item is judged against the CURRENT surface: keep what still applies, drop what a later commit made moot, and say which in the report.

## Why

A day of measured UX polish sat in a worktree nobody merged, and the review that produced it will not be repeated; the SHAs are the only record of what it wanted.

## Done when

Each of F21-F25 is either applied to today's Den with a CT or test proving the rendered fact, or recorded as moot with the commit that made it moot; `preserve/den-p3-polish` is deleted once the branch is empty of live work; the item's evidence names what carried over.

## Evidence

Filled at landing: what ran and where its output is.
