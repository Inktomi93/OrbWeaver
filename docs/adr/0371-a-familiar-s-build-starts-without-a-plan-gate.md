---
kind: adr
status: active
updated: 2026-12-02
---

# A familiar's build starts without a plan gate

## Context

4427 asked whether a build should open with a plan the user confirms before it writes anything. Two things settle it. First, the safety the gate would add already exists at the other end: a build writes into its own workspace, and what leaves that workspace is what the Den's Changes view puts in front of the user to approve. A plan confirmed up front is a second approval over the same work, taken before there is anything to look at.

Second, the live runs showed what the gate costs. On the same request a hosted model built without asking, while the local model stopped to ask a question the request had already answered, and the build sat on a held turn waiting for an answer it did not need. A gate makes that the default shape of every build instead of one model's mistake.

The ask tool now holds its turn (D370), which decides the price: a question costs one held workload row and the person's time, not a second build. That makes asking cheap enough to leave to the model's judgement at a real fork, and expensive enough that it should not be the opening move of every build.

## Decision

A build begins work in its first step. It states in its first reply what it is about to do, and it writes in its own workspace without waiting for approval. It calls `ask_user` only when the answer changes what it does next and cannot be inferred from the request or from what the workspace already holds — which plugin shape, which name, which of two surfaces. A question it could answer itself is a defect in the build, not diligence.

The approval that matters stays where it is: over what leaves the workspace, in the Changes view, before the diff lands.

## Consequences

A build costs one turn, not two. A wrong guess costs a diff the user rejects rather than a round trip, and the next build starts from the corrected workspace. The instruction stays in the system prompt's ask guidance, where it already says to ask with choices when the request leaves a real fork open; no new mechanism is added, because the loop already has the only one this needs.

The risk this accepts: a model that guesses where a person would have chosen differently. The Changes approval bounds it, and the ask remains available for the forks that matter.

## Alternatives rejected

- A mandatory plan confirmed before any write: rejected, it adds a turn and a wait to every build and duplicates the approval the Changes view already takes, before there is anything worth looking at.
- A plan only for multi-file or plugin builds: rejected as a second rule to maintain that still costs the turn, and the line between "small" and "multi-file" is exactly the judgement the model is already making badly in the case that motivated the item.
- Letting the build write and land without an approval: rejected, that removes the one gate the person actually reads.
