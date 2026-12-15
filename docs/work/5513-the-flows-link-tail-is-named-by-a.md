---
kind: bug
status: open
updated: 2026-12-15
priority: P1
challenge: B
scores: 1,2,1,1,1
area: tooling
blocked: on 5514
plan: unwired-tool
---

# The flows.link tail is named by a CPU profile and stops walking long single chains

## What

Evidence in `reports/scout/2026-12-14-engine-cost.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). In the real-tree run, `flows.files` took 680 s of the 1203 s walk, and 98% of its rounds came in its last ~150 s while `link open` fell to a few hundred pairs, `member matches` climbed, compiler wait sat at 1-2% and gc at 33-40%. Run `pnpm unwired all --profile=cpu,wall --trace=flow-walk` on the real tree, read the CPU profile for that window, and name the function. Suspects from code: `#memberMatchOf`, `#deepMembersOf` and `#operandWalkOf` in `tooling/src/unwired/engine/flows.ts`. Fix the mechanism (share or batch the chain walk, or a memo on the shared flights) with verdicts byte-identical.

## Why

One tail is a large share of every whole-tree run.

## Done when

The profile names the hot function in this item's evidence, the real-tree `flows.files` wall drops with the before and after numbers recorded, the graph output is byte-identical or every difference explained, and a cost case shaped like the tail is red before the fix.

## Evidence

Real-tree run on 9a96d1abb4: `flows.files` took 496 s of the 985 s walk, with 247k rounds and heap growing by 7.6 GB, and the most rounds of any pass. Its sampled heap profile, taken at the end of the build (`main-all5/out/graph.profile` in the claude-b job folder), puts 4.6 GB of the 16 GB live heap in objects allocated by `#memberMatchOf` in `tooling/src/unwired/engine/flows.ts`, the largest single holder.

On main at ca49545e8a: `#memberMatchOf` reads each value's members once through `NativeWorld.propertiesOfTypeOf`, and asks a named property only for a non-object value's apparent members. A match keeps a record only for a paired member or one a subtype supplies; the members ours that the value lacks go in a separate `missing` list for the trace origins. The proof case "one wide slot type handed many values asks with the values and members, not their product" in `tests/tooling/unwired/lens-cost.int.test.ts` asked 576 and 1632 before (red, bound 1440) and asks 336 and 640 after. The unwired suite and the codemod fixtures pass 1298 of 1298, and `pnpm typecheck` passes.

Still owed for this item's done line: a whole-tree build before and after, with the `flows.files` wall and peak heap recorded and the graph output byte-identical or every difference explained. The CPU-profile naming of the long-chain tail is also still open.
