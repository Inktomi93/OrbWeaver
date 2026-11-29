---
kind: work
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: imagery
lane: claude-b
plan: unwired-code
---

# The member pictures switch covers the model's image tool and gallery placement

## What

With the host switch "Let members make pictures of my characters" off, the model's `generate_image` tool refuses a portrait on a turn a member started, and a member's scene, background or free picture is filed into no host character's gallery (`packages/server/src/domain/chat/verbs/generate-image.ts:76`); add the member rejoin case to `tests/server/domain/imagery/verbs/member-subject-pictures.int.test.ts`.

## Why

Owner rulings: the switch covers the model tool and gallery placement too. Today a member's message can steer the tool into a host-paid portrait of the first seated character, and a member's picture still lands in the host's gallery.

## Done when

Red-first int tests through the tRPC door show the tool refusing a member-started portrait with the switch off (scene, background and free still run), no gallery placement for a member's picture with the switch off, and the rejoin floor; D298 states both.

## Evidence

Filled at landing: what ran and where its output is.
