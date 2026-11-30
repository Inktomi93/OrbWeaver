---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: A
area: buddy
plan: buddy
---

# The buddy remembers facts about its user and work, ranked by use

## What

Make each buddy memory a structured fact (about the user, a preference, a decision, or a project) extracted with structured output and kept in the consent-gated `buddy_memories` table, instead of tiered narrative digests. Redact secrets before any write. Rank facts by use and drop facts unused past a window. Run extraction in the background for finished, idle sessions, and skip short ones.

## Why

Owner ruling: memory works like Claude Code's and Codex's, as facts rather than chat recall's tiered summaries. The review found memory calls costly at every build's end, and memory text is not yet covered by the secret canaries.

## Done when

A finished session yields typed facts through structured output, never parsed prose. A planted key never reaches a fact. An unused fact drops after the window. A short or active session makes no memory call. Every memory call draws on the workspace limit. Consent and forget still hold. Each case is red-first through the buddy door.

## Evidence

Filled at landing: what ran and where its output is.
