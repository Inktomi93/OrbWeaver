---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,2,1,2,0
area: buddy
plan: buddy
---

# The familiar picks where a built plugin appears and the approval says where

## What

The plugin SDK offers several anchors (`PLUGIN_SURFACE_ANCHORS` in `packages/contracts/src/plugin/ui.ts`: settings, chat-flank, page, dialog and more), and a `page` surface gets its own entry in the Extensions section, as Card Atlas does. The owner's first familiar build, a standalone Minesweeper, landed on `chat-flank` only, so it shows only inside a chat room's side panel and the owner could not find it. The anchor guidance now lives in `packages/plugin-sdk/skills/ui-surfaces.md` and the buddy prompt. A live local build with a declared context window put a standalone dice game on a `page` surface and the familiar's reply said "Open it from Plugin pages (no chat needed)", so the guidance holds on a real model. The approval card's host-rendered surface line and a scripted Extensions proof remain.

## Why

A plugin the user approved and cannot find reads as broken, and a standalone game belongs on its own page.

## Done when

A scripted build of a standalone game declares a page surface and appears in Extensions; the approval card and the build result name each surface and where it opens; a CT covers the card's surface line.

## Evidence

Filled at landing: what ran and where its output is.
