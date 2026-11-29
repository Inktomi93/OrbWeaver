---
kind: work
status: open
updated: 2026-11-29
priority: P2
challenge: B
area: imagery
plan: unwired-code
---

# The model can make a picture during a chat turn through the image tool

## What

Add imagery's turn teaching contribution so a chat turn offers the registered `generate_image` tool (`packages/server/src/entry/compose/imagery.ts`), behind a per-chat or per-preset toggle that decides whether it is offered, gated by `resolveRoomRunAs` with the turn starter as 4249 builds it.

## Why

Owner ruling: the model should be able to make a picture mid-roleplay, as SillyTavern's image extension allows; today the tool is registered but no turn ever offers it, so it is dormant.

## Done when

With the toggle on, a chat turn offers `generate_image` and a model call through the tRPC door makes a picture; with it off the tool is not offered; a member-started turn with the member pictures switch off refuses a portrait; red-first tests through the tRPC door cover all three.

## Evidence

Filled at landing: what ran and where its output is.
