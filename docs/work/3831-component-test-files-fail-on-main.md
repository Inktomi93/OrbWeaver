---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,3,1,3,2
area: client
lane: wt/agent-af28ea34a72292b0f
plan: test-foundation
---

# Component test files fail on main

## What

A targeted run on main fails cases in chats-with-character-title-floor, platform-chat-arrival.suite, config-collection-retry, config-scroll-spy-goto, first-boot-boxes, platform-settings-composition.suite, regex-delete-focus, preset-editor-phone-reach, preset-row-delete and looks-hearth-thumbnail (all under tests/client/features). Several fail with 'list row has no list-row-title-qualifier'. The first-boot-boxes phone appearance case settles `config.appearance.looks` at 1105px against 1040px declared. The looks-hearth-thumbnail case's `/Hearth/` radio name resolves two rooms because the corpus holds a "Hearth copy" theme. tests/e2e/event-sequence.spec.ts also fails on main in two order-of-operations cases (opening a chat attaches on the one POST socket; a rename's chatUpdated frame and room list refetch).

## Why

A red component suite on main blocks the push barrier and hides new breaks.

## Done when

Each failing case is traced to the change that broke it, fixed at the root in production or in a stale test, and the ten files pass on main.

## Evidence

Filled at landing: what ran and where its output is.
