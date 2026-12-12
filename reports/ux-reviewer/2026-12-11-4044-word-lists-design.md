# 4044 Word lists: design-stage UX review

Verdict: **DO NOT BUILD AS WRITTEN. Build after the P1 folds below.** The shell placement is right. Six of the eight surfaces need changes before any client code, and three of those changes need a backend read or a primitive ruling first.

## Reviewed source

- Design: `.claude/worktrees/agent-a9b48f3b0602a7799/reports/lanes/2026-12-11-4044-word-lists-ui.md` (read whole, 130 lines).
- Backend under it: that worktree, uncommitted on `ff5019d8cf` (`packages/contracts/src/word-lists/index.ts`, `packages/inference/src/plan/words.ts`, `packages/contracts/src/preset/controls.ts`, `packages/server/src/domain/word-lists/`).
- Law read: D358, D68, D359, `pnpm doc show 4044`, `UI-Architecture-and-Layout.md` (whole), `ui-package-design.md` §6 and §12–§16, `UI-Primitives-and-Reuse.md` (whole), `client-architecture-lockdown.md` §0–§5.
- Precedent code read: `features/regex/{lib/regex-collection.tsx, surfaces/regex-member-surface.tsx, hooks/use-regex-script-form.ts, components/regex-bulk-bar.tsx, components/regex-context-body.tsx header}`, `lib/collection-contracts.ts:100-307`, `features/config/components/config-collection-landing.tsx:1-50`, `features/preset/components/{params-limits.tsx 1-340 and 630-711, logit-bias-editor.tsx, sequence-chips.tsx header, preset-import-dialog.tsx header}`, `components/{flow-dialog.tsx, entry-list-editor.tsx header}`, `@orb/ui` `combobox.tsx:1-280`, `table.tsx:1-100`, `slider.tsx` props, `indicator-dot.tsx`, `floating-chip.tsx`, `selection-bar.tsx:1-40`.

## Live evidence

Stage: snap `--isolated` band 0 at main `3390c0438ccb`, `ORB_SNAP_OWNER=ux4044`, on a clone of the owner's container db and assets (copied 2026-12-11 08:30). The assigned review worktree (`agent-acc707c4d28bb9962`) was removed mid-review, so snap ran from the main checkout against its own isolated stage; `:5173` was never used. On the clone I rebound the Chat role to the clone's vLLM row and added two banned phrases and one bias word to the "OpenAI (active)" preset, so the populated editors render. The band was released with `--stage-down --band 0`, and the clone was deleted.

| Run slot (`reports/runs/snap/`) | What it shows |
| - | - |
| `main-2368599-2026-12-11T08-31-27-103Z` | atlas and map; 15 config groups, `config:<group>` targets |
| `main-2378185-2026-12-11T08-31-47-656Z` | regex library landing, desktop: filter, Select scripts, New script, insights, rows |
| `main-2381050-2026-12-11T08-32-10-838Z` | regex member editor, desktop: autosave "Saved" in the drill row, no SaveBar; context tabs About · Applies |
| `main-2382220-2026-12-11T08-32-20-975Z` | regex context "Applies": Where it's attached, Attached by presets · 2 with names |
| `main-2386179-2026-12-11T08-32-46-931Z` | regex bulk, desktop: "2 selected · Enable · Disable · ⋯ · ×", no select-all |
| `main-2389308-2026-12-11T08-33-09-685Z` | preset deck on OpenRouter Claude (metered): no Banned phrases, no Word bias, no slop rows |
| `main-2395298-2026-12-11T08-33-55-889Z` | same deck after Chat role → vLLM: Banned phrases group and Advanced appear |
| `main-2400950-2026-12-11T08-34-47-197Z` | banned-phrase chips, desktop |
| `main-2402982-2026-12-11T08-35-03-563Z` | Word bias editor, desktop: "ozone -100 skipped: tokenize: transport failure"; add row defaults to -100 |
| `main-2405253-2026-12-11T08-35-22-412Z` | preset import dialog (FormDialog), desktop: dropzone, Cancel, Import preset |
| `main-2407716-2026-12-11T08-35-43-739Z` | regex bulk at phone 430x740 |
| `main-2409859-2026-12-11T08-36-09-153Z` | phone geometry eval: main 48→684 (636px), chrome above rows 318px, row window 209px, bar 61px |
| `main-2412452-2026-12-11T08-36-27-543Z` | Word bias at phone: the add input placeholder clips to "word or token numl" |
| `main-2414273-2026-12-11T08-36-37-910Z` | banned chips at phone |
| `main-2416368-2026-12-11T08-36-53-669Z` | preset import dialog at phone: about 435px tall with one step |
| `main-2418591-2026-12-11T08-37-13-455Z` | regex member at phone: context reached only through the topbar door |

## A1. Per-surface verdicts

| Surface | Verdict | Law or precedent behind it |
| - | - | - |
| Library list (collection group, rows) | OK with F3, F18 | Collections shelf, `CollectionContribution` (`lib/collection-contracts.ts:193`), `UI-Architecture-and-Layout.md` §4.2 Configuration row; regex landing run `main-2378185`. Row delete must use `RowActionsMenu`'s destructive slot, not a raw `AlertDialog` (`client-architecture-lockdown.md` §0.6, `orb/dialog-via-composite`). |
| Library detail (member surface) | BLOCK | F1 (bulk seam), F2 (SaveBar against D66 autosave), F21 (phone). |
| Effect scale | CHANGE | F8 (Slider has no marks: a primitive to raise), F19 (0 and the −100 step unnamed). |
| Member list: search and bulk edit | CHANGE | F1, F13, F14, F22; regex bulk precedent `regex-bulk-bar.tsx` header and run `main-2386179`. |
| Four-step import dialog | CHANGE | F9 (Replace without preview), F11 (three doors), F16 (raw `Dialog` named), F23 (phone height); precedent `preset-import-dialog.tsx` (preview before commit). |
| Preset attach Combobox and missing-name chip | BLOCK | F4 (D68 fork), F8 (free-text commit, no chip tone), F3 (rename breaks attachments). |
| Slop-list Select | CHANGE | F7 (proxy uses its own list by name, D359). |
| Extras Table | CHANGE | F15 (`Table` is a read-only paged data table; phone width). |
| "On this connection" status pane | BLOCK | F5 (tooltip-only reasons, color-only dot), F6 (route copy wrong), F17 (which connection, wrong empty-state door), F3 (no "used by"). |

## A2. States

| State | Named in the design? | Verdict |
| - | - | - |
| Empty library | Yes: `emptyText` plus create and import | OK. Copy must use the same scale words as the group description (F24). |
| Empty list | Yes: "No phrases yet. Add one per line, or paste a list." | OK once F11 drops the Paste button; then "paste" means paste into the add field. |
| Empty search result in a list | Missing | Add: "No phrase matches "<q>"." with a clear-search action. |
| Import errors | Yes, unreadable inline in step 1, name taken in step 3 | OK. |
| Import skip counts | Yes, all five `WORD_IMPORT_SKIPS` | OK as result copy. The counts must also show before commit (F9). |
| Add-row skips (duplicate, too long) | Missing | F12. |
| Metered or hosted connection | Yes, deck note and status pane line | Collides with D68 in the deck (F4). |
| Antislop proxy connection | Partly | F7: says "Sent to your antislop proxy", which is not what happens to the phrases. |
| No Chat connection | Wrong door | F17: "Pick a connection in the preset deck" points to the wrong place. |
| Unknown list name (deleted or renamed) | Yes, danger chip | Needs F3 (rename warning) and F8 (chip tone primitive). |
| Move with no other list | Missing | F14. |
| Loading | Yes for every surface | OK. The status pane's per-row dots must not flicker on scroll (F5). |
| Phone layout | Missing entirely | F21, F23, F5. Design §6 lists phone snaps as tests owed, but nothing in §2 to §4 says what phone looks like. |
| Gone member (deleted on another device) | Missing | Copy the regex `Script not found` arm (`regex-member-surface.tsx:46-61`). |
| A list at effect 0 | Missing | F19. |
| A phrase skipped because it contains a character or user name | Missing | F25. |

## A3. Copy

- **"Push down / Boost / Ban" on one scale: clear words, wrong mechanics if left as plain stops.** `isBanEffect` is `effect <= -100` (`contracts/src/word-lists/index.ts:38-40`). So "Ban" is one point, and −99 is a different mechanism: a bias, or a cut-and-retry push, not a ban. The label beside the number must change at that step. 0 is legal (`wordEffectSchema`) and has no word. Order the slider left to right: Ban · Push down · No effect · Boost, and read the current word into `aria-valuetext` through `thumbValueText`.
- **One vocabulary.** The group description says "boost, push down or ban" and `emptyText` says "more, less, or never". That is two vocabularies for one scale on one screen. Use the control words everywhere: "Phrases to boost, push down or ban, attached to presets by name." and "A word list holds phrases for the model to write more often, less often, or never."
- **"On this connection" is not clear.** It names no connection. In Settings the reader has no deck open, so "this" points nowhere. The status read answers for the Chat role (`wordStatusResultSchema.connection`). Title the pane with that name: "On VLLM · Qwen3.8…", with "your Chat connection" as the gloss line.
- **The route lines.** "Native ban" is jargon, and it also labels push-down lists as bans (design §4.1: "This covers bans and push-downs"). The contract has six routes (`WORD_ROUTES`), and the design writes four lines. Proposed words, one per route:

| Route | Line |
| - | - |
| `native-ban` | Never written. Orbweaver cuts the reply before it and asks again. |
| `native-push` | Written less. Orbweaver cuts it once and asks again with it pushed down. |
| `proxy` | Your antislop proxy handles this list. |
| `server-ban` | Your server bans it. |
| `bias` | Your server makes it more or less likely (`detail` says how). |
| `unused` | Not used: `detail`. |

- "Word bias" is already the deck's label for the bias editor (run `main-2402982`). Keep that word for the route, never "logit bias".

## A4. Findings, ranked

### P1: fold in before writing UI

**F1. "Select phrases" as `bulkSelect` is a dead toggle on the wrong screen.** The host draws `bulkSelect` in the library landing's control row, beside New. That is the screen that lists LISTS, with no member open (`collection-contracts.ts:283-300`; `config-collection-landing.tsx:13-15`; run `main-2378185` shows "Select scripts" there). Design §2 declares it as "Select phrases" that "runs inside the member surface". Pressing it on the landing changes nothing visible, which is a §0 dead toggle and a control far from its effect (§13). Fix: do not declare `bulkSelect` on the contribution, unless it selects lists for a list-level verb such as delete. Put a "Select" `Toggle` in the member surface's phrase toolbar. The checkbox rows and the `SelectionBar` go under the phrase `VirtualList`.

**F2. The SaveBar claim is false and breaks D66.** No collection member surface uses `SaveBar`; the only user is `features/character/surfaces/character-editor-surface.tsx`. Regex autosaves through `createAutosaveEntityForm` with `AutosaveStatus` in the drill row (`regex-member-surface.tsx:101`, `use-regex-script-form.ts:29`; run `main-2381050` shows "Saved"). The `UI-Architecture-and-Layout.md` header (D66) says editors autosave, with no Save/Set/Discard. `UI-Primitives-and-Reuse.md` §13.4 says entity editors autosave (D66 A4). Fix: name and effect ride `createAutosaveEntityForm`. The slider commits on Base UI's value-committed event, so one drag is one save. A taken name is a field error that keeps the typed text, plus the status retry.

**F3. Nothing reads which presets attach a list, and a rename silently detaches them.** A preset attaches by name. The backend keeps the old name on delete (`domain/word-lists/contract/service.ts:41`), and rename has no cascade (`verbs/write.ts:56` records only `renamed`). Design §2 promises a delete confirm "that names the presets attaching the list", but no read returns them; the router has no usage verb. The regex precedent's context pane answers exactly this question (run `main-2382220`: "Attached by presets · 2" with names, from `regex.listScriptUsage`). The design replaces that pane with connection status, so "which presets use this list" has no home. Fix:
1. Add a reverse read, `wordLists.usage`, that returns each preset naming the list in `wordLists` or `slopList`.
2. The context pane gets a "Used by presets · N" section above the connection status.
3. Rename names the N presets before it commits and offers to rename them too, through a backend verb in the same transaction. Without that verb, rename says plainly that those presets will stop using the list.
4. The delete confirm names the same N presets.

**F4. Ruling fork: D68 against D358 on the metered deck.** Owner ruling for this review: "The metered-connection state says the lists are not used." D68 (`docs/adr/0068-*.md`, Alternatives rejected): "Show an unsupported control with a marker or a 'not honored' list: the owner ruled it confuses users." Today the deck omits every word control on the owner's metered Chat connection (run `main-2389308`: no Banned phrases, Word bias or slop rows on OpenRouter Claude; they appear on vLLM in run `main-2395298`). The backend states `wordLists: { kind: "intent", …, states: () => true }` (`contracts/src/preset/controls.ts:184`), so the Combobox would render on metered, with the design's note under it. That is the marker D68 rejects. Default, with the reason: amend D68 in the build commit with one narrow clause. A preset's library attachment is intent that outlives a connection switch, so it renders on every connection, and a metered route shows one line naming the drop. Hiding it would make attached lists look detached, which is worse than D68's case. Also, the owner's ruling for this review asks for the statement. If the orchestrator prefers D68 untouched, the alternative is to omit the Combobox on metered and say "Lists are not used" only in the library status pane and the turn notice. Either way the build must not ship the note without the ledger change. Deadline: before the client leg starts.

**F5. Per-phrase reasons live in tooltips, and the dot carries meaning by color alone.** Design §4.2 puts an `IndicatorDot` plus a `Tooltip` on each row. A tooltip is invisible at touch (`ui-and-client.md`: essential copy never only in hover text), and a dot's tone is color-only meaning (§1, Sam). At phone, CONTEXT is a sheet behind the topbar door (run `main-2418591`), so the pane and the rows never share the screen. Also, a status read capped at `WORD_STATUS_PHRASES_MAX` and keyed to the visible window refetches on every scroll, and the dots flicker. Fix:
1. The status pane leads with counts: "182 never written · 15 written less · 3 not used". A "Show the 3" action filters the member list.
2. A row shows text only when its route differs from the list's route, as a `ListRow` subtitle (for example "Pushed down, not banned: one token only on this server").
3. The dot is `aria-hidden` beside that text, or is dropped.
4. Read status for the whole list in pages of 200 behind the counts, never per scroll window.

**F6. The route copy mislabels push-downs, and four lines do not cover six routes.** See A3. Fix: one total status vocabulary over `WORD_ROUTES` (`client-architecture-lockdown.md` §3: a status chip reads its tone and word from one total `StatusVocabulary`), so a new route fails `tsc`.

**F7. On an antislop connection the slop Select implies the library's phrases are used. They are not.** The proxy holds its own list, and only the name rides (D359; `plan/words.ts:9` and `:118-121`). A user who edits the library list's phrases sees no effect on that connection. Fix: on a connection that declares `antislop`, the Select's gloss reads "Your antislop proxy uses its own list named <name>. The phrases in your Word lists are not sent." The status pane for that list says the same. Also add one gloss line on what the slop list does that an attached list does not: it is never a ban (`slopEffect`), it is sent by name to the proxy, and it is skipped on a turn that states no names.

**F8. Primitive gaps. The owner rules a primitive before the build uses it.**
- `Slider` has no marks prop (`packages/ui/src/primitives/slider/slider.tsx` props). The three named stops need one: raise it.
- `Combobox` always commits typed free text on Enter and comma (`combobox.tsx:18-20`, `159-180`). A typo becomes a dangling "Not in your library" chip at once, and a list name with a comma splits into two chips. Raise a suggestions-only mode.
- The Combobox chip has no tone and no description slot (`combobox.tsx:244-249`). Raise both for the danger chip, and use a visible description instead of a tooltip (F5 reasoning).
- `FloatingChip` is the chip that floats over a room's content (`floating-chip.tsx:9`). It is the wrong primitive here. Use the Combobox's own chips.

**F9. Import "Replace its phrases" is destructive with no preview and no undo.** The design shows counts only after commit (§2.3 step 4). The precedent shows its answer first: the preset import dry-runs on `preset.previewFile`, then commits (`preset-import-dialog.tsx` header). Fix: add a preview read (or a dry-run flag on `importWords`) and show "Adds N, skips: …" before the Import button. Replace states "Removes M phrases from <list>" and needs a confirm (§5 error prevention).

**F10. The chat-notice doors land nowhere once the chips go.** `features/chat/lib/turn-warning-surface.ts:145` sends a banned-phrase drop to `PresetKnobTarget` `"bannedStrings"`, which lands on `BannedPhrases` (`sequence-chips.tsx:83`). The design deletes that control, so `params-limits.tsx:116-123` clears the request with nothing focused. The new `wordLists` drops (missing list, metered; `plan/words.ts:40-44`) need `adjustment-notice.ts` copy and a door: a missing list goes to the attach field; metered gets no door. The slop copy "only an antislop proxy takes it" (`lib/adjustment-notice.ts:129`, `:434`) becomes false, because the slop list now expands on own servers too. Fix: retarget the landing to the new Words cluster, add the `wordLists` target and copy, and rewrite the slop sentence.

### P2

**F11. Three doors add phrases to a list** (`UI-Architecture-and-Layout.md` §4.3 rule 10): the add `Textarea`, a "Paste" button that opens import, and the group import door. Fix: drop "Paste". The add field takes pasted lines. File import stays on the group band, and its "Existing list" option is preselected when opened from a member.

**F12. The add row is silent on skips.** `update.add` skips a phrase the list already holds (`updateWordListInputSchema` comment). Show "Added 3. 2 were already in the list." in place, beside the field.

**F13. One phrase cannot be removed without entering bulk mode.** Give each row a remove action: revealed on hover and focus, always visible at a coarse pointer (§4.3 rule 4). Follow it with an undo toast instead of a confirm.

**F14. "Move to…" as a `Select` inside the bar is the wrong primitive** (R4: a `Select` holds a value; an action's target is a menu). Bar width also matters: the regex bar measured two inline verbs plus a kebab as the most that fits (`regex-bulk-bar.tsx:13-23`). Fix: put Remove inline and "Move to…" as a submenu of the bar's kebab, listing other lists plus "New list…". With no other list, "Move to…" offers only "New list…".

**F15. `@orb/ui` `Table` is the wrong home for the extras.** It is a read-only, client-paged data table with 10 rows per page by default (`table.tsx:11`, `:54-57`). Today's three-control add row already clips its placeholder at phone width (run `main-2412452`: "word or token numl"), and a phrase · effect · remove · move row is wider. The current editor also shows each word's tokens (run `main-2402982`), and the design drops that readout. Fix: `ListRow` entries in the `EntryListEditor` anatomy (`components/entry-list-editor.tsx`, the deck's own precedent), each with its route line from F6. "Move to a list…" goes in the row menu.

**F16. The design names a raw `AlertDialog` and a raw `Dialog`.** Use `RowActionsMenu`'s `destructive` slot or `DestructiveAction`, and a `FlowDialog` or `FormDialog` (`client-architecture-lockdown.md` §0.6 and §3, `orb/dialog-via-composite`).

**F17. The status pane's connection is under-specified.** Design §4 gives the input as `{ connectionId?, entries }`, but the contract has no `connectionId` (`wordStatusInputSchema`). The design says it reads "the target the deck reads", but the pane lives in Settings, where no deck is open. The empty copy, "Pick a connection in the preset deck", sends the reader to the wrong place: the Chat role is set in Settings, Connections, Model roles (run `main-2393335` text). Fix: name the Chat connection (A3). The empty arm reads "No Chat connection yet." with a door to Model roles.

**F18. Export is missing, but import claims the format.** JSON import accepts "an exported list". D121-D's row anatomy puts Export on the row kebab (`collection-contracts.ts:270-276`). `LIFECYCLE_DOORS` (`packages/server/src/entry/compose/portability.ts:338`) needs a word-lists row: either the door or the reason there is none.

**F19. Scale states.** 0 has no word, and the −100 step changes mechanism. See A3.

**F20. The deck placement is not stated.** Today Banned phrases sits in Output and Word bias sits in Advanced. Put attach, slop and extras in one "Words" section (`Section kicker`) after Output. DRY breakers stay where they are.

**F21. The member surface does not fit a phone as specified.** Measured on the lighter regex landing at 430x740: 318px of chrome above the rows leaves a 209px window, with a 61px bar under it (run `main-2409859`). The word-list member adds a name field, a slider with a number field, and a multi-line add box. That pushes the list under the `VirtualList` floor, and the soft keyboard on search hides it entirely. Fix:
1. The name rides the drill row as the title, with rename in the drill row's menu (world-info "Edit details" precedent), or as one compact field.
2. The effect is one row.
3. Search and a single-line add field (pasted lines split) share one pinned toolbar above the list.
4. The bulk bar pins at the foot.

**F22. There is no "Select all shown".** A list holds up to 10,000 phrases. Add "Select all N shown" to bulk mode, scoped to the search filter.

### P3

**F23. Four stacked steps are too tall for a phone dialog** (the one-step preset import is already about 435px, run `main-2416368`). Show the guessed format as one line with "Change", and reveal the radio group only on demand.

**F24. Two vocabularies for the scale.** See A3.

**F25. The name rule is silent.** A phrase that contains a room character's or the user's name never rides (`plan/words.ts:11`, `:79`). The status pane states this rule in one line.

## Suspicions (not confirmed)

- What the `bias` route does with a Ban-effect multi-token phrase on a server without native ban: a `-100` bias on every token would block other words that share them (D358 Context: llama.cpp "bans every token of a phrase"). I did not trace the backend path. If it does this, the status line must warn in the danger tone.
- Two lists that hold one phrase with different effects resolve silently ("a ban outranks any other effect", `plan/words.ts:12`). The pane may owe a "held by another list at Ban" line. Not probed.

## ARIA and navigability recommendations

- The status dot: `aria-hidden`, with the meaning in text (F5).
- The effect slider: `thumbValueText` set to "Ban", "Push down 40", "No effect" or "Boost 30". The `NumberField` twin is named "Effect value".
- The Combobox missing chip: its name carries the state per N3, for example "Slop: not in your library". Remove is `removeActionName(name)`.
- Phrase checkboxes are named by the phrase ("Select "a testament to""), like the regex rows (run `main-2383930` map).
- The bulk kebab is named with the count ("More actions for 3 phrases"), as `regex-bulk-bar.tsx:192` does.
- Import steps: each step is a `Fieldset` with a legend, and the result is announced through the dialog's status region.

## Taste and flow verdict

The skeleton is right. A word list is a library, the library lives on the Collections shelf, the member editor is CONTENT, and context is CONTEXT. That is exactly where a cold user looks after using Regex scripts. Three things still flow badly:
1. The design moves the one question the regex pane answers, "where is this used?", out of the pane and replaces it with a connection question the user cannot see from Settings. Both belong in the pane, "used by" first.
2. Adding phrases has three doors, and removing one phrase has none outside bulk mode. That is backwards for a 10,000-row list.
3. The preset half spreads one idea over three different controls: a chip box, a single Select, and a data table. A user who wants "push 'ozone' down in this preset" has to know which of the three to use. One "Words" section with one list grammar (attached lists as chips, extras as rows, the slop list as one row with its own gloss) reads as one feature.

The live precedents themselves look fine on desktop. The regex bulk mode at phone is already tight (209px of rows), and that is the budget this design spends three more controls from.

## What is working

- Collections-shelf placement, `ListRow` rows with a `Badge` for the effect, `askName` create and a band-level import. This is the regex anatomy, and it matches run `main-2378185`.
- The Combobox is the right primitive by value type (R4: multi-select chips). The import dialog keeps its state on a typed error. Every skip reason is typed and counted.
- The backend already names every drop: missing list, metered (`plan/words.ts:40-44`). The UI only has to surface it, with no new inference work.

## The single biggest opportunity

Make the member's CONTEXT pane answer "what happens to this list" in two sections: "Used by presets · N" (with rename and delete safety from that read), then "On <Chat connection>" with counts and a filter. Per-row text appears only for exceptions. That one pane removes the tooltip problem, the rename trap, the delete-confirm data gap and the connection ambiguity together.

## Instrument coverage

| Instrument | Status |
| - | - |
| `--map --atlas` | RAN, `main-2368599` |
| Surface maps of each precedent | RAN, the slots in "Live evidence" |
| Screenshots, desktop and phone | RAN, the 16 slots above, each one read |
| `--aria` | RAN on the import dialog (`main-2405253`, `main-2416368`) |
| `--text` deck read | RAN (`main-2389308`, `main-2395298`, `main-2402982`) |
| Phone geometry `--eval` | RAN (`main-2409859`) |
| `--design-audit`, `--contrast`, Lighthouse | SKIPPED: the reviewed surface does not exist yet, and the precedents are not under review |
| Motion and perf | SKIPPED: no motion in the design under review |
| Keyboard walk | SKIPPED: no rendered target. ARIA recommendations are given instead |
| Appearance and pane-state cases | SKIPPED: design stage. Owed on the built surface (design §6) |
| Nielsen score | Not applicable: focused design review, verdicts per target instead |
