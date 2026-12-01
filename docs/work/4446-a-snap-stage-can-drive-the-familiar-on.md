---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,2
area: tooling
plan: buddy
---

# A snap stage can drive the familiar on a local or a cloud connection

## What

`pnpm snap / --dirty --stage-connection local` binds the stage owner's chat role to a `vllm` row that does not declare tool calls, so the hatch popup lists it disabled (`option "snap stage local engine · qwen3.8-27b" [disabled]`, run slot `reports/runs/snap/main-2058794-2026-12-01T19-42-06-478Z`) and a snap drive can only hatch from the operator's cloned dev-db row. The same seam is the one a cloud drive needs: `--stage-connection NAME` binds `chat` to a key from the environment, but the familiar needs a connection it can HATCH on (tool calls declared, bound to the buddy role), and a stage with no operator db has no such row at all. So the stage cannot own its model lane for the familiar, locally or in the cloud, and every drive leans on data the stage was supposed to keep out.

## Why

Every snap drive of the familiar needs a hatchable connection, and the stage deliberately starts without one; the operator's dev db is not the place to get it.

## Done when

`--stage-connection local` authors a connection that declares tool calls and can be bound as the familiar's model, so the hatch picker enables it and a snap drive hatches and builds from it with no dev-db connection present; naming a cloud key from the environment does the same (the account's console models included), binding that connection to the buddy role rather than only `chat`; a disabled option names the capability it lacks; a test asserts the stage connection input declares tools and that both the local and the cloud path can hatch.

## Evidence

Filled at landing: what ran and where its output is.
