---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# The buddy's questions offer answer choices

## What

Let `ask_user` take optional structured choices, two to four with at most one marked recommended, beside the free-text question. The Den shows them as one-tap answers and keeps a typed reply open. The chosen answer starts the next turn as the user's reply.

## Why

Claude Code's question tool and MCP elicitation both take structured options. Today `ask_user` (`verbs/agent-tools.ts:62`) takes only a free-text question, so every answer has to be typed.

## Done when

The `ask_user` schema accepts and validates choices, and refuses more than four or two recommended. The Den renders the choices and a free reply, and a tap sends the choice as the reply through the normal door. Tests are red-first through the buddy door and a CT on the Den.

## Evidence

Filled at landing: what ran and where its output is.
