---
kind: adr
status: active
updated: 2026-12-13
---

# A frame document's fault is contained, classified and shown as the frame's own error state

## Context

An interactive card, a styled reply and a plugin surface each draw in a routed frame (D294, D354). The page builds the frame's document before the frame draws: it mints a routed handle, renders the markup to static HTML, and reads the app's stylesheets for the rules the markup can match. Author content then runs in the sandbox. Each of those steps can fail for a reason that belongs to the document or its handle, and each failure has to stop at the frame: a broken card must not unmount the room around it.

Law 6 in `docs/law/Spine-TypeScript-and-Patterns.md` says a catch decides by the error's class. No ruling says what a frame fault is, which faults the page contains, or who is told. Each catch site decided alone. One answers a constant state and reports; the plugin surface answers nothing when its mint is refused, so a broken surface looks the same as an empty one and its author cannot tell them apart.

## Decision

**Containment.** A fault that belongs to a frame document, its mint or its handle is contained at the frame. It never unmounts the surface around it.

**Classes.** `FrameFault` is a tuple-backed union. Each member names one class of fault the page can recognise:

- a mint the server refused, or whose answer was not a mint
- a mint the network dropped
- a renderer module that failed to load
- a handle the frame lost twice
- a document whose scripts were stopped
- a document that reported no height in time
- a carry past a frame limit

Each member has one owned predicate that reads the error or the frame's report. A predicate tests the class of the error (an owned error class, a `DOMException` name, the module-load failure of a dynamic import), never its message text. The mint hooks already narrow a fetch failure with `isFetchFailure` in `packages/kit/src/fetch-failure/index.ts`; the other classes follow that shape.

**Recognised faults.** A recognised fault becomes a `FrameFault` value. The frame draws its own error state for it, in the place the document would have drawn, with copy chosen by a total `Record` over the tuple. The copy names the class and carries no authored bytes. The fault is also logged once with its class and the frame kind (card, reply or plugin).

**Degrades.** A fault the frame survives, such as a stylesheet the CSSOM refused to read or a selector the parser did not take, is logged by class and the frame draws without the lost rule. Only a fault that stops the frame draws the error state.

**Unrecognised errors.** An error no predicate recognises is a defect in our code, not a fault of the document. It is rethrown to the surface's error boundary and reported, never answered with the error state.

**No silent containment.** A frame hook never resolves a failure to `undefined`, an empty render or a bare `failed` state. Every non-ready outcome carries a `FrameFault`.

**Homes.** The tuple, the predicates and the `FrameFault` type live with the sandbox frame in `packages/ui/src/content/sandbox-frame/`, because the document builder in `packages/ui/src/markdown/frame/frame-document.ts` raises the render and stylesheet faults and the client imports the ui package. The copy record lives in the client beside the plain-reply notice (`packages/client/src/components/plain-content-notice.tsx`), so a member added to the tuple fails `tsc` there until it has its copy. `PLAIN_REPLY_REASON` in `packages/client/src/lib/render-trust.ts` narrows to the reasons that are not frame faults.

**Sites.** Each catch or rejection handler that guards a frame document cites this decision or changes to follow it: `useFrameDocument` in `packages/ui/src/markdown/frame/frame-document.ts`, `postMint` in `packages/client/src/data/use-card-frame.ts`, `mintPluginFrame` and `revokePluginFrame` in `packages/client/src/data/use-plugin-frame.ts`, and `decoded` in `packages/client/src/components/framed-link-confirm.tsx`.

## Consequences

A card author and a viewer see why a frame did not draw. A defect in the page's own render path reaches the error boundary and the error ring instead of hiding behind the fault state.

Built with work item 3444. `FRAME_FAULTS` and its predicates live in `packages/ui/src/content/sandbox-frame/frame-fault.ts`, behind their own `@orb/ui/frame-fault` door because the client's data hooks also compile in the node world. The copy record and `FrameFaultNotice` live in `packages/client/src/components/plain-content-notice.tsx`. Both reasons `PLAIN_REPLY_REASON` held were frame faults, so it narrowed to nothing and was deleted; a reply too heavy to frame carries `carry-over-limit`.

A card keeps its srcdoc floor (D294): a faulted card draws on that floor with the error state under it, so a card is never blank and still says why. A reply draws its inert path with the error state under it (D354). A plugin surface has no floor, so it draws the error state inside its attribution shell where it used to draw nothing. A refused framed link in `decoded` is a degrade the frame survives, so it shows no error state.

The owner delegated sign-off on this decision; the lane that built 3444 recorded it on 2026-12-13.

`orb/no-blind-catch` already refuses a catch that answers a constant without reading its error. This decision adds the frame classes and the error state the catch answers with.

## Alternatives rejected

Contain every error in a frame hook and log it. That hides a defect in our own render path behind the same state as a refused mint.

Let every frame error reach the app error boundary. A card author's broken mint would blank the room around it.

Show only the log. The author of a card has no way to read the error ring, so a contained fault would stay invisible to them.
