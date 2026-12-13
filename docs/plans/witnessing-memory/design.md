---
kind: plan
status: parked
updated: 2026-12-13
rank: 31
blocked: owner
---

# A character's prompt holds only what that character witnessed

## Goal

On a turn voiced by one character, the prompt holds only what that character witnessed: its history and its memory. Narrator turns stay room-wide. The human history floor stays a separate axis. Design only for now; the owner wants the design settled before any build, because group rooms hold artificial characters and the change is likely bigger than it looks.

## Shape

Not yet built. Each step below is a design question to settle first. The starting point is reports/research/witnessing-memory.md, which records what our law claims, what the code does, the gaps between the two, and how Lorealm and Molfar Vertep do it. Questions to answer:

- How witnessing works for artificial characters in a group room, including characters the buddy or automation adds.
- Exact digest spans: `seq_start` and `seq_end` on `chat_digests`, and blocks cut at roster changes.
- One room bucket filtered by containment, replacing the duplicate per-character buckets.
- A witnessed verbatim history per speaker.
- Whether in-scene presence, which Molfar tracks per reply, is wanted beyond roster presence.
- The room setting, and how Preview shows it.
- The ADR amending D55 and narrowing D106.

Build items get minted once the design is ruled.

## Rejected

Filtering only the memory summary while the verbatim history stays room-wide. Both competitors that do witnessing filter the whole prompt, so a summary-only filter does not deliver the guarantee.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
