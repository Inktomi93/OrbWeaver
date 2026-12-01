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

The plugin SDK offers several anchors (`PLUGIN_SURFACE_ANCHORS` in `packages/contracts/src/plugin/ui.ts`: settings, chat-flank, page, dialog and more), and a `page` surface gets its own entry in the Extensions section, as Card Atlas does. The owner's first familiar build, a standalone Minesweeper, landed on `chat-flank` only, so it shows only inside a chat room's side panel and the owner could not find it. Teach the familiar to pick the anchor that fits (a standalone game or tool as a page, a scene helper on the chat flank), and name the plugin's surfaces and where to open them on the approval card and in the build's result.

## Why

A plugin the user approved and cannot find reads as broken, and a standalone game belongs on its own page.

## Done when

A scripted build of a standalone game declares a page surface and appears in Extensions; the approval card and the build result name each surface and where it opens; a CT covers the card's surface line.

## Evidence

Filled at landing: what ran and where its output is.
