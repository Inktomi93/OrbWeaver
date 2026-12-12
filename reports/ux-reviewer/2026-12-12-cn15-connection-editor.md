# UX review: cn15 connection editor rebuild-guard flow

**Verdict: SHIP WITH FIXES.** No P0 or P1. The queue does what the lane says: edits are not lost, each confirm opens in turn, Cancel discards, a refusal does not hide the next confirm, and leaving tells the user. The user-facing parts around it are weak, though. The new status line is off screen and gone before the save. It is not reliably announced. Focus after the confirm lands on the wrong row. The refusal line goes false once the next edit lands. The drop toast names nothing. Under house routing those five P2s go back to the lane before merge, and the P3s go to the board.

## Source and data

- Reviewed source: branch `wt/agent-a0ba3a819406e8c06` at `d85105c9c267` (legs 5–7 on top of main; `git rev-list --left-right --count main...HEAD` = 7 3).
- CT evidence: `tests/client/features/credentials/components/connection-editor-background-rebuild.ct.tsx`, 7/7 passed with `--trace on`, `CT_PORT=3947`. The data is the synthetic corpus. Traces are in `reports/ux-reviewer/uxcn15-ct/`, and the frames I cite are in `reports/ux-reviewer/2026-12-12-cn15-evidence/`.
- Stage evidence: `pnpm snap --isolated --ref d85105c9c2` on band 0 (server 8888, vite 5273), using `--stage-db`, a clone of the release container's db and assets (read-only `docker cp`). The signed-in owner is the container owner. The bound text embedder is the built-in `jina-clip-v2` connection. Desktop is 1280x800 fine pointer; phone is `--mobile`, `coarse:dpr3:430x740`. The box ran at loadavg 35–47 on 24 cores throughout, so every timing below is load-suspect: the shapes are real, the magnitudes are inflated.
- Not reachable on the stage: a preview refusal (the built-in provider takes listed models only, and the clone drops saved keys) and a timed drop on leave (the preview answers in about 300 ms, before a rail click lands). Both are judged from the CT's rendered frames instead.

## Per-target verdicts (brief order)

| Target | Verdict |
| - | - |
| Confirm copy clarity | Holds up structurally: title, counts, what pauses, Cancel first and focused. Three pre-existing copy defects (F8). |
| Status line clarity | Words are fine; placement and lifetime fail (F1). |
| Refusal line | Survives the next confirm as designed, but does not say which edit it refused and stays after a later edit lands (F4). It also duplicates the house refusal alert (F7). |
| Drop toast | Honest, but names neither the change nor the connection, and offers no way back (F5). |
| Tone and design-system use | Clean. The diff composes `@orb/ui` `Text`, the client `ConfirmDialog` and `notify.warn` (the toast primitive). It adds no raw values, `className` or hand-rolled UI. |
| Focus order and return | Opens on Cancel (good). Returns to the vector-width row, not the control that made the edit (F3). |
| Screen-reader announcement | Status line: not reliable (F2). Toast: rides the Base UI region with the house role policy; fine. |
| Phone layout | Confirm fits at 430x740, with Cancel at 73x48 and Rebuild index at 121x48. The status line is a full screen above the tapped switch (F1). The switch jumps 48 px when its write lands (F9). |
| Does dropping on leave read as data loss? | Yes, and it is a loss. The copy is honest about it, but the user can't act on it (F5). |
| In-flight state of the preview | The weakest part (F1): about 200–330 ms of off-screen text, then nothing during the write and landing. My first width save on the stage went over 20 s with no confirm, no alert and nothing near the control. |

## Findings

### P2

**F1. The pending state is invisible where the user acts, and it ends before the save.**
- What: `GuardedEditsWaiting` (`connection-editor-refusal.tsx:74`, mounted at `connection-editor.tsx:459`) renders under the editor header. The guarded controls a user presses most (the background switch in Purpose, the vector-width row in Advanced) sit far below it. `waiting` counts only the edit asking its preview plus the queue (`reindex-confirm.tsx:92`). The `settling` head (written, waiting to land) is not counted, and `aria-busy` (`connection-editor.tsx:440`) drops with it.
- Evidence, stage desktop (`uxcn15-rect.log`): when the switch was pressed it sat at 402–434 px in an 800 px viewport, and the status line was at top −465 px, off screen, for about 200 ms.
- Evidence, stage phone (`uxcn15-m4.log`): the switch was at 227 px; the status line was at −752 px.
- Evidence, gap after the preview (`uxcn15-flipon.log`): the status line was gone at 468 ms, but the switch only flipped at 1947 ms. For about 1.5 s it showed the old value, with no status and `aria-busy="false"`.
- Evidence, double press (`uxcn15-double.log`): the switch was disabled only while the request was pending (434–572 ms). It then stayed enabled on the old value, with no status, until 5380 ms. The queued second press waited all of that before it asked its own preview (3838 ms).
- Why it hurts: the user presses a switch, nothing near it moves, and the text that would explain it is off screen. They press again, and the switch stays enabled during the preview, so a double press queues two identical edits. The line's own words ("before it's saved") are false while the write is in flight, because by then the line is gone.
- Fix: say the pending state at the control that made the edit, the way `TopEmbedderNote` already keys `checking.path` to a fact row. Count the `settling` head in `waiting` (and in `aria-busy`) until the landing settles. Delay showing the line about 400 ms, so a fast preview does not flash. Disable or coalesce a repeat press of the same control while its edit is queued.

**F2. The status line is not reliably announced.**
- What: `GuardedEditsWaiting` mounts a `role="status"` element that already holds its text, inside the editor `Stack` that turns `aria-busy="true"` at the same moment. The house primitive's own header, `packages/ui/src/primitives/aria-announcer/aria-announcer.tsx`, says: "a live region inserted while already containing its text is not reliably announced, so never unmount it". `aria-busy` on an ancestor also tells AT to hold changes until busy clears, and busy clears exactly when the line unmounts (log: busy and status appear together at 135 ms and clear together at 468 ms).
- Why it hurts: Sam presses the switch and hears nothing about the check, the queue count or the wait.
- Fix: send the text through the editor's existing `AriaAnnouncer` (`connection-editor.tsx:442`, mounted persistently), or keep the status region mounted and empty. Don't nest the announced line inside the busy subtree.
- Evidence: code plus DOM (`uxcn15-flipon.log`). Effect on a real screen reader: not measured; the harness has no AT.

**F3. Focus after the confirm closes jumps to the vector-width row, whichever control opened it.**
- What: `useReindexConfirm`'s `finalFocus` in the editor (`connection-editor.tsx:274-277`) focuses `factRowId(VECTOR_WIDTH_FACT_KEYS)` whenever that row is mounted, which is whenever Advanced is open.
- Evidence, stage phone (`uxcn15-m7.log`, `stage-phone-confirm-from-switch.png`, `stage-phone-after-cancel-focus-on-width-row.png`): the confirm was opened from the background switch. After Cancel, `activeElement` was the `connection-fact-row` "vector width 768 numbers" at top 549 px, not the switch at 338 px. For a confirm opened from the width row itself (`uxcn15-c4.log`), returning to that row is correct.
- Why it hurts: a keyboard or screen-reader user cancels and lands on an unrelated row further down; the next Tab continues from there (WCAG 2.4.3). A model pick at the top of the editor is moved and scrolled to Advanced.
- Fix: carry the triggering element (or a focus callback) on each `QueuedEdit`, and return there. Use the width row only for a width edit.
- Note: this `finalFocus` is on main (`git show main:…/connection-editor.tsx:273`). The queue widens it: every confirm and cancel in a queue now ends there.

**F4. The refusal line doesn't say which edit it refused, and it goes false after a later edit lands.**
- What: the preview refusal renders `embedRefusalText(refusal)` with no embedder or model name (`reindex-confirm.tsx:215-217`): "This embedder refused its key, so its vector width couldn't be checked and nothing changed. Check the key under Credentials, then try again."
- Evidence (CT, `ct-refusal-line-stale-after-second-pick-landed.jpeg`): the second pick (`corpus-embed-v2-third`) was confirmed and landed, and the line still says "nothing changed" and blames the key, while the same key just served the third model.
- Documented intent: `reindex-confirm.tsx:213` and lane report leg 6 keep the line beside the next confirm on purpose, so the user reads why the first edit did not save. That choice holds. The defect is the text, which becomes false once the next edit lands.
- Why it hurts: the user is told to fix a key that works, and that nothing changed after something did.
- Fix: name the refused change ("`corpus-embed-v2-alternate`: the provider refused the key for this model, so it wasn't saved") so the line stays true, or clear it when a later edit lands.

**F5. The drop toast names nothing, appears in another section, and gives no way back.**
- What: `reindexDroppedNotice` (`packages/client/src/lib/embedder-rebuild.ts`): "A change wasn't saved" / "You left while it was still being checked. Make it again to save it."
- Evidence: `ct-drop-toast-in-chats.jpeg` (production `AppShell` story). The toast shows in Chats, over a section unrelated to connections.
- Why it hurts: it reads as data loss, and it is one. But the user can't tell which change, on which connection, or where to redo it. "Make it again" assumes they remember a switch they pressed on another screen. The trigger window is short on a fast server, but long on a slow one (my first stage width save sat over 20 s).
- Fix: name the field and the connection label ("Allow background work on Built-in embeddings wasn't saved"). Add the toast's action, "Open connection", which reopens the editor (the notice type already carries `action`, per `toast-notify.ts`). Keep the warning tone.

### P3

**F6. One discarded edit resets every saved field, including a field holding a different queued edit.**
- What: the editor bumps one `discardedEdits` counter (`connection-editor.tsx:140`) into `resetKey={fieldReset}` on server URL, model and name (`:482`, `:495`, `:508`).
- Evidence (CT frames): after the first pick is refused (`ct-refused-pick-field-reset-before-confirm.jpeg`) or cancelled (`ct-cancel-first-pick-field-shows-saved-while-second-queued.jpeg`), the field shows "Picked: corpus-embed-v2" while the confirm for the queued `-third` pick is opening. It jumps to `-third` only when that pick lands. Positive control: before the first cancel the CT asserts the field shows `-third`.
- Suspicion, not proven rendered: `SavedTextField` remounts on its key, so a preview refusal arriving while the user types in Name or Server URL would drop the keystrokes and focus.
- Fix: reset only the field whose edit was discarded.

**F7. Two renderings of one refusal.** The preview refusal is a bare `Text role="alert" tone="destructive"` with no prose cap and no `data-refusal` slot (`reindex-confirm.tsx:215`). The write refusal is `EmbedRefusalAlert`, `tone="warning" cap="prose"` (`connection-editor-refusal.tsx:28`). Same refusal kinds and same copy builder, but two tones and two measures. One home per concept: render `EmbedRefusalAlert`. Pre-existing on main; seen more often now that it stands beside the confirm.

**F8. Confirm copy (pre-existing, on the surface under review).**
- A sentence starts lowercase: "...rebuilds it. model changed from corpus-embed-v2 to ..." (`ct-confirm-open-model-change.jpeg`). `moveSentences` in `embedder-rebuild.ts` interpolates the server's lowercase `fact.name`.
- The body is one seven-sentence paragraph; lead with the change and its cost, and put the rest after.
- On the cloned data, a width edit the user just made reads "The earlier embedding model's settings weren't recorded, so what changed can't be named" (`stage-desktop-confirm-width-512.png`, `stage-phone-confirm-from-switch.png`). The client knows the patch it sent and could name it.
- The body swaps to the generic "unknown cost" copy while the dialog fades out (`ct-confirm-closing-generic-copy-swap.jpeg`), because `take()` nulls `pending` before the exit animation. Keep the last preview through the close.

**F9. The background switch jumps 48 px when its write lands** (phone 227 → 275 px, desktop 402 → 354 px; `uxcn15-m4.log`, `uxcn15-rect.log`). The resolver line above it ('"embed" is a background task and connection … does not allow background work') mounts or unmounts with the switch value. This is a layout shift under a thumb, and that line is raw resolver prose in a warning tone. Pre-existing, not this lane's.

## Rulings touched

- Lane leg 6 ruling "Leaving drops the queue with a notice" (`reindex-confirm.tsx` header, lines 9–11): not contested. F5 asks only that the notice name what it dropped.
- Lane leg 6, "an edit queued before the refusal arrived does not clear it" (`reindex-confirm.tsx:213`): not contested. F4 asks that the kept text stay true.

## ARIA-navigability recommendations

- `[data-edits-waiting]` (`connection-editor-refusal.tsx:76`): move its text into the persistent `AriaAnnouncer` at `connection-editor.tsx:442`, and keep it out of the `aria-busy` subtree (F2).
- `useReindexConfirm` `finalFocus` (`connection-editor.tsx:274`): return focus to the triggering control (F3).
- The preview refusal `role="alert"` (`reindex-confirm.tsx:215`): when the next confirm opens one round trip later, the alert sits in the modal's hidden background; the CT itself reads it with `includeHidden: true` (line 282). Speaking the refused change's name (F4) at least gives the announcement content that can't be mistaken for the next edit. Whether the dialog's opening cuts the alert off is not measured.
- The confirm itself is clean: `alertdialog` named by its h2, the description is a paragraph, focus opens on Cancel and Escape cancels (`uxcn15-c3.log`).

## Taste and flow

The confirm looks right: compact, dark elevated panel, destructive-tone primary on the right, Cancel quiet and first (`stage-desktop-confirm-width-512.png`, and the phone shot fits with room to spare). The text inside is a wall, though: seven sentences at a fine measure, and the one fact the user needs ("you changed X, so Y gets deleted and rebuilt") is buried mid-paragraph.

The status line looks like an afterthought: micro gloss text pinned under the header (`ct-status-two-changes-waiting.jpeg`), visually indistinguishable from the editor's help copy, and nowhere near the switch that caused it. The flow is weird by §14 physics: the user acts in Purpose or Advanced, and the feedback lands at the top of the pane, off screen.

The refusal line is small red text in a different style from the editor's other refusal alert, and it outlives its truth (F4). The drop toast is honest but orphaned: a warning about "a change" in a section that has nothing to do with it.

Cold, a first-timer can read the confirm and act. They can't tell from the screen why a switch they pressed did not move for a second or more.

## What is working

- The queue's ordering logic: a model change judged after the switch lands gets its own confirm. CT case 4 proves it, and the lane's plant shows it is load-bearing.
- Confirm basics: focus opens on Cancel, Escape cancels, focus returns to the width row for a width edit, and phone targets are 48 px tall.
- Design-system discipline in the diff: no raw values, no hand-rolled surfaces, copy centralized in `embedder-rebuild.ts`.

## Single biggest opportunity

Move the pending and refused states next to the control that made the edit, and keep them until the edit lands. That one change fixes F1, most of F4, and gives F2 a natural persistent home.

## Retractions

None.

## Instrument coverage

| Instrument | Status | Evidence / reason |
| - | - | - |
| Atlas and map | RAN | boot run `reports/runs/snap/agent-a0ba3a819406e8c06-921213-…/run.json`; editor `--map`/`--aria` runs 968561, 986687 |
| ARIA tree | RAN | `uxcn15-c3.log` (confirm), editor ARIA in run 968561 |
| Computed state over time (MutationObserver series) | RAN | `uxcn15-flipon.log`, `uxcn15-double.log`, `uxcn15-rect.log`, `uxcn15-m4.log` |
| Keyboard walk and focus return | RAN (partial) | focus on open, Escape, and after Cancel (`uxcn15-c4.log`, `uxcn15-m7.log`); no full Tab chain through the editor, because focused scope was the confirm |
| `--design-audit` desktop | RAN, NO-VERDICT | run 1026329: `population completeness: absent`, exit 2. Judged families clean on the editor at rest; one unrelated P3 (duplicate "notifications" door in the settings list). `uxcn15-da.log` |
| `--design-audit --mobile` | SKIPPED | box at loadavg ~40 kept killing long session calls (`ORB-LOAD-KILL`); phone geometry taken by direct measurement instead |
| `--contrast` on status/refusal lines | SKIPPED | the status line lives about 200–330 ms and the refusal line is CT-only; both use shared `Text` voice tokens. The at-rest audit contrast family judged 110 candidates with 0 affected |
| Motion / CLS | SKIPPED | no animation added by the diff; the switch shift (F9) is measured by geometry, not by the CLS instrument |
| Lighthouse | SKIPPED | focused review of one editor flow; no page-load change |
| Appearance cases (defaults/maximal) | SKIPPED | the diff adds no styling; components inherit tokens |
| Light theme | SKIPPED | as above |
| Pane-state cases | SKIPPED | no pane geometry change |
| Screen reader | SKIPPED | no AT in the harness; F2 rests on code, DOM and house law |
| Drop on leave, live | SKIPPED on stage | the preview answers before a rail click lands; the CT production-shell frame is the evidence |
| Preview refusal, live | SKIPPED on stage | not reachable (built-in provider; keys dropped in the clone); CT frames are the evidence |
| CT traces | RAN | 7/7 passed, `reports/ux-reviewer/uxcn15-ct/` |

## Cleanup

Band 0 released with `pnpm snap --stage-down --band 0`. The container clone at `reports/container-clone/` was deleted from this worktree, along with the stage's copied data dir and the one run-slot screenshot that showed the clone's chat list. See the review card for confirmation.
