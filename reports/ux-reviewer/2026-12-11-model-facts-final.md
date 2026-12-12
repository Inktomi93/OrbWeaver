# UX review: model-facts final pass (0292, 5259, 5261, 5262, 5267)

Verdict: SHIP WITH FIXES. There is no P0 or P1. Four P2s and eight P3s.

- Source reviewed: main at `11542adde4c56903401f7116c663ec7346abea36`. The isolated stage ran `--ref 11542adde4`, stage band 0, `--stage-auth local`.
- Data: a clone of the owner's container (`docker cp orbweaver:/app/data/{db,assets}` into `reports/ux-reviewer/2026-12-11-mf/container-clone/`). The clone holds personal data. Do not commit it.
- Signed in as the clone's owner ("Nate"). The account's own dark theme was in effect unless a case says otherwise. The light-theme case used `--theme Light`.
- CTs: the 7 named suites all passed (53 passed, `CT_PORT=3187`). The 5 targeted cases were rerun with `--trace on`. Their traces and extracted frames are under `reports/ux-reviewer/2026-12-11-mf/ct-traces/` and `reports/ux-reviewer/2026-12-11-mf/ct-frames/`.

## Per-target verdicts (brief order)

1. **Search during indexing (0292)**. Works. Polish is owed.
   - Live, Characters target, query "pirate captain": the status line read "Downloading the search model — showing keyword matches for now." It sat above 7 keyword hits (slot `search-keyword-fallback`, `data-cause="downloading"`, role=status, contrast 8.45:1).
   - About a minute later, a fresh load answered semantically with 20 rows and no fallback line.
   - The in-place flip with no reload is proven only by the CT (`corpus-search-fallback.ct.tsx` case 1, passed). The live cause cleared before a watch could catch it.
   - The indexing, reindexing and unavailable wordings were not reachable on the clone. They are CT-proven only.
   - Slot names: the two names are right, and the rename row is wrong (F8).
2. **Phrase-ban cut count (5261)**. Copy is correct. The rendered surface was never reached.
   - The CT proves the count is in the DOM and absent on a clean reply. The server suite proves the member read (`tests/server/domain/chat/engine/variant-word-cuts.int.test.ts:100`).
   - No CT or live run produced a cut. The owner's chat connection is hosted, and no word list applies there. The trace frames caught only skeletons for the transcript case. The metadata-row geometry at phone width is unmeasured.
   - The host's wire section renders below the whole prompt (F12).
3. **Risk warnings (5262)**. Content is right. Delivery is broken at real widths (F1). The copy overclaims for two of the three risks (F9).
   - The name-in-room notice has no rendered test. It was judged from source (F11).
4. **Shipped slop lists (5259)**. The three lists, the source and the licence render. The tiering misleads (F3). The source address is clipped (F2). The source sits under the wrong heading (F10).
5. **Tools-on notice on a plain send (5267)**. The title is right. The description still speaks the Continue mechanic and claims a tool ran (F4).

## Findings

### P2

**F1. A risky phrase's reason is truncated in the phrase rows on every narrow layout.**
- What: the risk line rides the `ListRow` subtitle. That subtitle truncates to one line because `subtitleWrap` is unset. The cut falls in the reason, which is the part that tells the user why.
  - Word list editor: `packages/client/src/features/word-lists/components/word-phrase-list.tsx:164`.
  - Preset's own phrases: `packages/client/src/components/words-section.tsx:303` through `packages/client/src/components/entry-list-editor.tsx:124`.
- Evidence (live, clone, list "Risk check" at Ban):
  - Phone 430px, all five risk lines clipped (scrollWidth/clientWidth 528/308, 409/308, 409/308, 406/308, 528/308). Screenshot: `reports/runs/snap/main-568930-2026-12-11T21-53-56-406Z/snaps/ux-wl-phone-light-rows.png`.
  - Desktop 1280 with the context pane open: "the" and "because" clipped at 528/458 ("so nearly every …"). Screenshot: `reports/runs/snap/main-566710-2026-12-11T21-53-27-828Z/snaps/ux-wl-risk-context.png`.
  - The preset path is inferred from the same primitive and prop. It was not rendered live, because a hosted Chat connection hides the Words section (D68).
- Why it hurts: a sighted user sees "Risky as a ban: it is one of the most common Engli…" and never learns the consequence. The full text is in the DOM, so a screen reader gets it and the eye does not. At phone width the context pane that holds the full text is two taps away.
- Fix: give these rows `subtitleWrap` (a two-line clamp), or front-load a short form such as "Risky ban: very common word". Raise `ESTIMATED_ROW_PX` for wrapped rows so the virtual list does not jump.
- Instrument note: `--design-audit` `text-overflow` excluded 60 of 61 candidates as `scrollManaged` and passed this surface. The eye and the eval caught it. Run: `reports/runs/snap/main-587007-2026-12-11T21-57-47-890Z`.

**F2. The shipped list's source address is clipped mid-word, with no ellipsis, and it is not a link.**
- What: `packages/client/src/features/word-lists/components/word-list-context-body.tsx:103`. `Text wrap="anywhere"` sits inside the `CopyButton` subject. The subject forces `white-space: nowrap; overflow: hidden`, so the wrap never happens. The ellipsis sits on the parent and the overflowing child is a block, so the text clips hard.
- Evidence:
  - Desktop: the `copy-button-subject` measures scrollWidth 360 / clientWidth 259, and the address shows "https://github.com/sam-paech/ant". Eval in run `reports/runs/snap/main-560680-2026-12-11T21-52-03-183Z`. Screenshot: `reports/runs/snap/main-558957-2026-12-11T21-51-37-388Z/snaps/ux-wl-strong-applies.png`.
  - Phone: 360/305, showing "…antislop-". Screenshot: `reports/runs/snap/main-589378-2026-12-11T21-58-15-374Z/snaps/ux-wl-phone-source.png`.
- Why it hurts: the section exists to carry attribution and licence terms. The one address it gives cannot be read whole, and it cannot be opened, only copied.
- Fix: render the address as an external link (the file already imports `ExternalLink`) that wraps anywhere, with the copy action beside it. Alternatively, give `CopyButton` a wrapping subject variant in `@orb/ui` and do not override it at the call site.

**F3. The three shipped lists read as one list at three strengths. They are three disjoint slices of one source.**
- What: `packages/default-content/src/manifest.ts:63-65` names them "Slop phrases: strong / medium / mild". `packages/default-content/src/word-lists.ts:119-121` splits the merged source by effect, so each phrase sits in exactly one list.
  - Nothing on the landing, the rows or the About tab says so. The About tab shows only the generic "Phrases to boost, push down or ban, attached to presets by name." (`reports/runs/snap/main-556828-2026-12-11T21-51-07-046Z/snaps/ux-wl-strong-context.png`).
  - The landing sorts them alphabetically: medium, mild, strong (`reports/runs/snap/main-554274-2026-12-11T21-50-35-630Z/snaps/ux-wl-landing.png`).
- Why it hurts: a first-timer who wants "gentle anti-slop" attaches "mild" and gets the 652 least-sloppy phrases. The 1197 worst phrases are never pushed down. That is the opposite of the intent, and nothing on screen corrects it.
- Fix: say it where the choice is made. Add one line on the shipped lists, or in the source section, such as "One of three lists from antislop-sampler, each holding different phrases; attach all three for the whole list". Alternatively, name the lists by tier and order them strongest first.

**F4. The plain-send tools-on notice still describes a continuation and claims a tool ran.**
- What: `packages/client/src/lib/adjustment-notice.ts:376-381`.
  - Title: "Tools were on, so the reply didn't start from your prefill". This is correct.
  - Description: "This turn also runs a tool, and a reply the model continues can't stop and call one at the same time. So the assistant prefill at the end of your prompt was sent as a finished message, and the model wrote a new reply."
- Evidence: CT frame `reports/ux-reviewer/2026-12-11-mf/ct-frames/client-features-chat-compo-c3339--only-w/18.jpeg`. The Continue variant is beside it, in `…cd64c--only-w/15.jpeg`.
- Why it hurts:
  - On a plain send, tools are only offered, and no tool may have run. "Also runs a tool" sends the user looking for a tool call that is not in the transcript.
  - "A reply the model continues" is the Continue mental model that 5267 set out to remove.
  - The preset editor calls this thing a "response prefill" (`packages/client/src/lib/injection-copy.ts:11`), not an "assistant prefill".
  - The notice offers no way to fix it. The code returns `false` for a Params door at `packages/client/src/features/chat/lib/turn-warning-surface.ts:206`.
  - "Your prompt" and "your prefill" are the host's, and a member reads the same words.
- Fix: replace the description with text like "Your preset ends the prompt with a response prefill, and a reply can't start from a prefill while tools are offered. The prefill was sent as an ordinary message, and the model wrote its own reply. To keep the prefill, turn tools off for this chat or move the prefill off depth 0 in the preset's Prompt." Offer the host a door to the preset's Prompt.
- Prior ruling: the no-silent-vanish ruling, cited in the 5267 commit, holds. The notice still fires. This finding is about the words only.

### P3

**F5. The fallback cause line merges into a second fine-print paragraph and exposes "request limit".**
- What: `packages/client/src/features/discovery/components/corpus-search-results.tsx:148` and `:335-338`. The cause line and the lexical coverage gloss are two `voice="gloss"` lines at 11px with no gap between them. The second line ends "…from 326 indexed cards; request limit 20."
- Evidence: `reports/runs/snap/main-545529-2026-12-11T21-48-59-910Z/snaps/ux-cs-fallback-desktop.png`.
- Why it hurts: the status that says the results are degraded reads as part of a 5-line block of fine print. "Request limit" is developer vocabulary that a Characters user never chose to see.
- Fix: give the cause line its own spacing or a notice voice, and keep the coverage line out of the fallback branch, or reword it.

**F6. "Keyword matches" names the lexical engine, while the same screen uses "Keywords" for a different feature.**
- What: `packages/client/src/features/discovery/lib/corpus-control-names.ts:35-40`.
  - The Insights readiness pane on the same screenshot lists "Keywords — Needs chat memory", a memory-derived feature.
  - The lexical engine is also called "Text" in the target picker, "card text" on the paused button and "card wording" in the gloss.
  - All four fallback strings use an em dash in chrome copy (§6, `em-dash-overuse`).
- Evidence: the same screenshot as F5.
- Fix: one name for the engine. "Text matches" fits the picker's "Text". Use a sentence break instead of the dash.

**F7. A keyword-to-semantic flip remounts the result list and drops keyboard focus. Code confirmed, effect unproven.**
- What: `packages/client/src/features/discovery/components/corpus-search-results.tsx:145-182`. The fallback branch renders `[Text, CardTextHits]` and the semantic branch renders `[ResultsStatus, CorpusSearchDisclosure, …, CorpusResultsList]`. Position 1 changes component type, so every row unmounts.
- Why it hurts: a keyboard user on a keyword result when the 5-second poll turns semantic lands on `<body>`. No probe ran, because the live cause cleared before one could. The flip is a one-time event per query.
- Fix: keep the list at a stable tree position across both branches, or restore focus to the search field on the flip.

**F8. The owner-CSS rename row sends the retired download slot to a slot the default target never renders. The slot names themselves are right.**
- What: `packages/client/src/owner-css/renames.ts:83-84` says "Every cause semantic search cannot serve shares one paused line" and points `search-model-downloading` at `see: "search-paused"`.
  - On card targets (Characters is the default), the download line renders as `search-keyword-fallback[data-cause="downloading"]` (`corpus-search-results.tsx:148`). Only non-card targets render `search-paused` (`:207`).
  - Live evidence: `data-cause="downloading"` on `search-keyword-fallback`, run `reports/runs/snap/main-545529-2026-12-11T21-48-59-910Z`.
- Judgment: two slots is correct. One is a status over a degraded answer. The other is a refusal with actions. Merging them would let one theme rule restyle two different states. The defect is the comment and the `see` pointer.
- Fix: correct the comment, and let `see` name both slots (it is typed as one `string` in `packages/client/src/owner-css/hook.ts:30`). Or point it at `search-keyword-fallback`, since the default target shows that slot.

**F9. Two of the three risk reasons overclaim.**
- What: `packages/client/src/lib/word-risk.ts:150-152`.
  - "Short: it turns up inside many other words." The native phrase ban requires a word boundary ("ban" never matches inside "banana", `packages/kit/src/phrase-ban/index.ts:7`), so this is false on the route where bans run natively.
  - "Punctuation: nearly every reply needs" it. That is false for "—", the most common deliberate slop ban. Live: the "—" row shows this line (`ux-wl-risk-rows.png`, run `reports/runs/snap/main-564465-2026-12-11T21-52-52-558Z`).
- Fix: "short: it can match far more than you mean"; "punctuation: it can cut text the reply needs".

**F10. The context pane puts Source and the risk list under "Where it's used". The About tab, where a user looks for provenance, shows only the generic group line.**
- What: `packages/client/src/features/word-lists/components/word-list-context-body.tsx:70-75` and `:86-89`.
  - The file header scopes this body to "what happens to this list". Provenance is outside that scope.
  - The risk entries are bare paragraphs (ARIA: heading plus 5 paragraphs, no list). They read `“the”. Risky as a ban: …`, with a period after the closing quote.
- Evidence: `reports/runs/snap/main-558957-2026-12-11T21-51-37-388Z/snaps/ux-wl-strong-applies.png`; ARIA in `reports/runs/snap/main-566710-2026-12-11T21-53-27-828Z/evidence/aria.json`.
- Fix: move Source to the About tab. Render the risks as a list with the phrase as the item's lead.

**F11. The name-in-room notice tells every member to edit the host's preset, and its advice contradicts itself.**
- What: `packages/client/src/lib/adjustment-notice.ts:577-581`: "To keep the ban, reword the phrase in the preset's Words section or the list."
  - Rewording an exact name ban makes it stop banning the name, so it does not "keep the ban".
  - A member cannot open the host's preset. The surface header at `turn-warning-surface.ts:11-13` says a member's notice has no Params door. The copy has no viewer branch.
  - No client test renders this copy. Only server suites raise the warning.
- Fix: for example, "Names are never banned, so a ban on this name is skipped in this chat. Remove it from the list if you don't need it." Branch the last sentence for members.

**F12. The host's cut phrases sit at the bottom of the "What this reply sent" dialog, below the whole prompt. The count on the message is not a way in.**
- What: `packages/client/src/features/chat/components/variant-wire-viewer.tsx`, where `WordCutsSection` comes after Logprobs in `WireProvenance`.
- Evidence: CT frame `reports/ux-reviewer/2026-12-11-mf/ct-frames/client-features-chat-compo-4d350-mes-eac/21.jpeg`. The section is out of the first viewport.
- Fix: put the cuts near the top for a cut reply, or make the host's metadata count open the dialog at that section.

## ARIA and keyboard notes

- The risk text is in each row's accessible content in full, even where it is visually truncated (F1). Sam is fine and the sighted user is not.
- The context-pane risk entries need list semantics (F10).
- The corpus list pane holds three simultaneous `role=status` regions during fallback: the suggestion count, the cause line and the result count. Each is distinct and stable, which is acceptable.
- The focus drop on the flip is F7.
- `Copy Source address` has a correct name. The address itself has no link role (F2).

## Taste and flow verdict

- **Corpus.** The fallback works and reads honestly. It looks like fine print: two gloss paragraphs jammed together under a toggle that does not apply to keyword hits. The eye lands on the results, which is right. The reason they are degraded is easy to miss.
- **Word lists.** The editor rows are clean and calm. A warning that looks exactly like a route note does not read as a warning, and it truncates before the reason.
  - The context pane is the better home: full sentences, readable in both themes (15.56:1 light).
  - It mixes three concepts under one "Where it's used" heading.
  - The shipped lists look tidy on the landing. They invite the wrong mental model: three strengths, pick one.
- **Notices.** The tools-on toast is well placed and sized. Its body copy still speaks to the Continue user.

## What is working

- The fallback answers at once with real matches, names its cause, and turns semantic on its own. On the clone the encoder finished downloading in about a minute, and the next search was semantic.
- Risk warnings are advisory, never blocking. They are total over a closed union. They render correctly in dark and light (contrast 15.56:1 and 7.37:1).
- The shipped lists start unattached and carry their licence visibly.

## Single biggest opportunity

Make each word-list warning readable where it shows, and make each shipped list say what it is. F1, F3 and F9 are one theme: the user cannot act on information the UI cuts off or never states.

## Retractions

- An early session (`ux-mf`) booted a second stage on band 1 with the dev db, because `--stage-auth local` was missing from the boot call. Its one map run is discarded. Band 1 was torn down at once, and no evidence in this report comes from it.

## Instrument coverage

| Instrument | Status |
| - | - |
| `--map --atlas` | RAN: `reports/runs/snap/main-528837-2026-12-11T21-46-19-548Z` |
| map / ARIA per surface | RAN: corpus `main-544459…`, word lists `main-554274…`, `main-558957…`, `main-564465…`, `main-566710…` |
| screenshots desktop 1280x800 | RAN: listed per finding |
| phone (`--mobile`) | RAN for word lists (`main-568930…`, `main-589378…`). SKIPPED for the corpus fallback, because the download cause cleared before a phone run |
| light theme (`--theme Light`) | RAN for word lists (`main-583705…`). SKIPPED for corpus and notices, for the same reason, and because notices are CT-only |
| contrast | RAN: fallback line 8.45:1, risk text 15.56:1 and 7.37:1 |
| `--design-audit` | RAN desktop on the risk editor, population-verdict=complete, 1 off-target P3 (`main-587007…`). Mobile SKIPPED, because the desktop run already showed the text-overflow family excludes these rows |
| keyboard walk | SKIPPED: the new surfaces add no new controls except the copy button. Names were checked by ARIA |
| motion / perf | SKIPPED: no new animation on any target |
| Lighthouse | SKIPPED: focused review, no new landmarks or forms |
| live turn (5261, 5267, name-in-room) | SKIPPED: the owner's chat connection is hosted, so no list applies, and `--stage-connection local` gives no proven native phrase ban. CTs plus trace frames stand in |
| named CTs | RAN: 53 passed. The 5 targeted cases were rerun with traces |
| console triage | 0 errors on every run. Warnings are boot-time and not on target |
