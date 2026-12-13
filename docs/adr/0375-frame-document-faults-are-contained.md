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

Each member is recognised in one owned place. A class raised as an error has an owned predicate that tests the error's class (an owned error class, a `DOMException` name, the module-load failure of a dynamic import), never its message text: `isFrameRendererUnavailable` for a renderer that failed to load, and `isFrameMintUnreachable` for a mint the network dropped, which narrows with `isFetchFailure` in `packages/kit/src/fetch-failure/index.ts`. A class decided from evidence that is not an error is typed at the one site that reads that evidence: a refused mint from the mint's status and its parsed answer, a lost handle from the frame's second miss notice, a stopped script and a missing height from the class `SandboxFrame` reports when it falls to its floor (`FrameFloorFault`), and a carry past a limit from the carry budget.

**Recognised faults.** A recognised fault becomes a `FrameFault` value. The frame draws its own error state for it as a status, which the frame names as its description. `FrameFaultsBySurface` types the classes each surface (card, reply or plugin) can reach, so a class a surface cannot reach is unrepresentable there. The copy is a total record over each surface's classes. Each line says what the reader sees, what is missing and why, in the reader's words, and never carries authored bytes. A class the reader can clear by asking again, a dropped mint or a handle that expired before load, offers a control that mints again. The client logs the fault as a warning with its class and surface, once by the site that decided it. A warning, because a contained fault is no page error.

**Degrades.** A fault the frame survives, such as a stylesheet the CSSOM refused to read or a selector the parser did not take, is returned to the client, logged by class once a page, and the frame draws without the lost rule. A framed link the confirm refuses to decode is also a degrade: the link opens nothing and the frame draws on. Only a fault that stops the frame draws the error state.

**Unrecognised errors.** An error no predicate recognises is a defect in our code, not a fault of the document. The document builder and both mint hooks hold it and throw it during the next render, so it reaches the surface's error boundary, never the error state. An error that settles after its frame unmounted has no boundary and goes to the page's global handler.

**No silent containment.** A frame hook never resolves a failure to `undefined`, an empty render or a bare `failed` state. Every non-ready outcome carries a `FrameFault`.

**Homes.** The tuple, the predicates, the degrade classes and the `FrameFault` type live in `packages/ui/src/lib/frame-fault.ts`, which both the sandbox frame and the document builder in `packages/ui/src/markdown/frame/frame-document.ts` reach. The client imports it through its own door, `@orb/ui/frame-fault`, because the client's data hooks also compile in the node world. The copy record and `FrameFaultNotice` live in the client beside the plain-reply notice (`packages/client/src/components/plain-content-notice.tsx`), so a member added to the tuple fails `tsc` there until it has its copy. A reply too heavy to frame carries the `carry-over-limit` class; the plain-reply notice has no reason that is not a frame fault.

**Surfaces.** A card keeps its srcdoc floor (D294): a faulted card draws on that floor, so a card is never blank. The error state sits under the card's header, above the floor. The script-dead floor cannot report its height, so it keeps a fixed height that can leave empty space under a short card. A notice under that space would fall below the fold on a phone and contradict the drawn card, so the reader meets the explanation first. A reply draws its inert path with the error state under it (D354). A plugin surface has no floor, so it draws the error state inside its attribution shell.

**Sites.** Each catch or rejection handler that guards a frame document cites this decision or changes to follow it: `useFrameDocument` in `packages/ui/src/markdown/frame/frame-document.ts`, `postMint` in `packages/client/src/data/use-card-frame.ts`, `mintPluginFrame` and `revokePluginFrame` in `packages/client/src/data/use-plugin-frame.ts`, and `decoded` in `packages/client/src/components/framed-link-confirm.tsx`.

## Consequences

A card author and a viewer see why a frame did not draw. A defect in the page's own render path reaches the error boundary and the error ring instead of hiding behind the fault state.

The owner delegated sign-off on this decision.

`orb/no-blind-catch` already refuses a catch that answers a constant without reading its error. This decision adds the frame classes and the error state the catch answers with.

## Alternatives rejected

Contain every error in a frame hook and log it. That hides a defect in our own render path behind the same state as a refused mint.

Let every frame error reach the app error boundary. A card author's broken mint would blank the room around it.

Show only the log. The author of a card has no way to read the error ring, so a contained fault would stay invisible to them.
