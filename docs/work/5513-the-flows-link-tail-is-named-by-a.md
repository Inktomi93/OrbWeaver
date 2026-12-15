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

Real-tree run on 9a96d1abb4: `flows.files` took 496 s of the 985 s walk, with 247k rounds and heap growing by 7.6 GB, and the most rounds of any pass. Its sampled heap profile, taken at the end of the build (`main-all5/out/graph.profile` in the claude-b job folder), puts 4.6 GB of the 16 GB live heap in objects allocated by `#memberMatchOf` in `tooling/src/unwired/engine/flows.ts`, the largest single holder. Each slot and value type pair's match is kept for the whole run in `#memberMatches`. It holds one record for every slot member, unpaired members included, and the slot-side facts (its members and their declarations) are rebuilt for every value the slot is paired with. A wide slot type paired with many values therefore costs pairs times slot members in memory and asks.

Proof test, red on main: commit 5af6ce878c on branch `wt/cb-proofs` adds "one wide slot type handed many values asks with the values and members, not their product" to `tests/tooling/unwired/lens-cost.int.test.ts`. Its `flows.files` sends fit 28 + 3.5 × (values + members) + 1 × (values × members) exactly, so the product term is one `propertyNamedOf` ask per slot member per value. At 16 it asks 576, at 32 it asks 1632, over the bound of 2.5 times. A throwaway change that reads the value's members once through `state.membersOf` and matches by name passes it. The home for that read is `NativeWorld.propertiesOfTypeOf` in `tooling/src/unwired/engine/native.ts`, which already asks a type's properties once and keeps them until the answers are released. Check the change against the whole unwired suite before taking it: `propertyNamedOf` may answer for apparent members of unions, intersections and primitives that a property list does not hold. Still to fix after the asks: keep only paired or supplied members in a match, so the heap stops holding a record per unpaired member. Merge the branch with the fix, never alone, because the test is red until then.
