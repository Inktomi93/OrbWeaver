// RAWVIEW — the per-variant WIRE INSPECTOR: the prompt THIS reply's shown swipe actually sent, read back off
// `message_variants.promptSnapshot` (`chat.getVariantWire`). The RETROSPECTIVE twin of the CONTEXT panel's
// Preview tab: Preview renders what the NEXT turn will send, this replays what a PAST turn did — the answer
// to "why did it say that" when the room's preset/roster has since moved on.
//
// WHY IT LIVES ON THE MESSAGE ROW, NOT IN THE PREVIEW TAB (the graft receipt): the Preview tab
// (`chats-section.tsx` → `AssemblyPreviewPanel`) is the chat's host-only diagnostic home, but its plane is
// CHAT-level and PROSPECTIVE, and `CommittedChatContext` carries no message/variant selection — it structurally
// cannot scope a per-VARIANT read. The per-variant diagnostic home that DOES exist is the message metadata
// row (`MessageMetadataRow`: the shown swipe's model/tokens/gen-window/cost): a quiet click-to-reveal trigger
// whose query fires only on the click is an arm of that row, not a new surface.
//
// HOST-ONLY, TWO BELTS. The server verb is `requireHost` (matrix `getVariantWire: "host"`) because a stored
// assembled prompt carries the roster's cards at FULL fidelity (the D22 `memberCardVisibility` bypass), the
// hidden-class spans the §3.6 member strip removes (the wire projection rides them verbatim — the model
// always sees them), and the whole assembled history, including slots below a clamped member's D16 floor.
// The client belt is the trigger's own `host` gate: a member never renders it, so they never fire a read that
// would refuse — the affordance itself doesn't advertise a plane they can't have. The server gate is the
// AUTHORITY; this one is UX (never the reverse).
//
// THE FOUR RECORDED INPUTS, NOT JUST THE PROMPT. `VariantWireView` serves `promptSnapshot` + `params` +
// `macroDraws` + `rawContent`/`macroFreezes`: the three fields that answer "why did it say THAT" for a
// NONDETERMINISTIC turn — stamped per variant and host-gated — render here beside the prompt. Together they
// are the whole nondeterministic input set (draws ∪ freezes ∪ params ∪ prompt): running the volatile registry
// over `rawContent` with the recorded draws + freezes reproduces the stored body byte-exactly.
//
// THE PROVENANCE BLOCK IS NOT INSIDE THE PROMPT ARM, DELIBERATELY. `rawContent`/`macroFreezes` are about the
// stored CONTENT, not about a prompt, and the documented reason the freeze record exists at all is the
// greeting-swipe gap — a variant committed by a verbatim/greeting seed carries NO prompt (`prompt: null`) and
// can still carry freezes. Rendering them only beside a non-null prompt would hide them on exactly the case
// they were minted for, so the empty-prompt arm keeps its honest "nothing was captured" answer and the
// provenance sections render beneath it either way.
//
// THE WIRE IS SHARED, THE PROVENANCE IS THIS FILE'S. The prompt halves, the in-history injections, the tool
// definitions and the send settings are drawn by `WireViewer` (`packages/client/src/components/wire-view.tsx`), the
// renderer this snapshot adapts to. The macro draws, the freezes, the authored text and the macro slice are the
// chat's own provenance arms and stay here.
//
// The read is mounted only while `open` (a suspending child under a `QueryBoundary`) — never eager per row — and immutable once committed
// (`staleTime: Infinity`): an edit mints a new variant and a swipe appends one, so a variant's stamped prompt
// never changes. A NOT_FOUND is a TYPED gone-arm (the `MemberCardViewer` precedent), never a swallowed catch:
// it is what a deleted message, or a foreign variantId, resolves to.

import type { VariantWireView } from "@orb/contracts/chat";
import type { ChatId, MessageVariantId } from "@orb/kit/ids";
import { EmptyState } from "@orb/ui/empty-state";
import { Icon, ScrollText } from "@orb/ui/icons";
import { Section, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import type { WireView } from "#components";
import { QueryBoundary, ViewerDialog, WireSlabSection, WireViewer } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { logprobLine, sentInjectionLabel, testId, trpcErrorCode } from "#lib";
import {
  WIRE_AUTHORED_TEXT_HEADING,
  WIRE_DYNAMIC_PREFIX_HEADING,
  WIRE_NO_PROMPT_DESCRIPTION,
  WIRE_NO_PROMPT_TITLE,
  WIRE_STATIC_PREFIX_HEADING,
  WIRE_VIEWER_TITLE,
  WIRE_WORD_CUTS_GLOSS,
  WIRE_WORD_CUTS_WHAT,
  wireTokenScoresHeading,
  wireWordCutsHeading,
} from "../lib/chat-surface-names.ts";
import { VARIANT_WIRE_GONE_TITLE, VARIANT_WIRE_READ } from "../lib/message-action-names.ts";
import { wordCutLine } from "../lib/message-readout-names.ts";
import { MacroSliceDetail } from "./macro-slice-detail.tsx";

export interface VariantWireViewerProps {
  readonly chatId: ChatId;
  readonly variantId: MessageVariantId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Open scrolled to the phrase ban's cuts, for the door that is the count of them. */
  readonly revealCuts?: boolean;
}

/** The transport-mapped domain NOT_FOUND — a deleted slot, or a variant that is not this chat's (the
 *  `messages.chatId` belt). Discriminated by the code, never a bare catch (`MemberCardViewer` precedent). */
function isNotFound(error: unknown): boolean {
  return trpcErrorCode(error) === "NOT_FOUND";
}

// What each prompt half holds; the shared slab draws them with their bytes.
const STATIC_HALF_GLOSS = "The cache-stable half: the preset's fixed sections: prose, cards and always-on world info.";
const DYNAMIC_HALF_GLOSS = "The per-turn half: memory and databank recall, guided steering, trigger-gated sections and keyword-matched world info.";

/** A stored snapshot as the shared wire view reads it. The snapshot records the prompt as two halves plus the
 *  injections the turn spliced into history — never a message array — so its halves are slabs and its injections the
 *  transcript rows. */
function wireViewOfVariant({
  prompt,
  params,
}: {
  readonly prompt: NonNullable<VariantWireView["prompt"]>;
  readonly params: VariantWireView["params"];
}): WireView {
  return {
    slabs: [
      { heading: WIRE_STATIC_PREFIX_HEADING, gloss: STATIC_HALF_GLOSS, text: prompt.static },
      { heading: WIRE_DYNAMIC_PREFIX_HEADING, gloss: DYNAMIC_HALF_GLOSS, text: prompt.dynamic },
    ],
    messages:
      prompt.afterHistory.length === 0
        ? null
        : {
            heading: `In-history injections (${String(prompt.afterHistory.length)})`,
            what: "in-history injections",
            rows: prompt.afterHistory.map((injection) => ({
              label: sentInjectionLabel(injection),
              role: injection.role,
              depth: injection.depth,
              content: injection.content,
            })),
          },
    tools: [],
    // A reply stamped before effective settings were recorded carries `{}`, which must read as "not recorded", never
    // as "ran under no settings".
    params: params === null ? null : { values: params, empty: "Not recorded for this reply." },
  };
}

/** The per-turn RANDOM-PICK draws (`macroDraws`) — macro → input → the value that was drawn, frozen at
 *  commit so a swipe/continue of this slot resolves the identical pick. Renders nothing when the turn drew
 *  nothing (null, or the recorded-but-empty `{}` a turn with no random-pick macro writes). */
function MacroDrawsSection({ draws }: { readonly draws: VariantWireView["macroDraws"] }): ReactElement | null {
  const lines =
    draws === null ? [] : Object.entries(draws).flatMap(([macro, inputs]) => Object.entries(inputs).map(([input, value]) => `${macro}.${input} = ${value}`));
  if (lines.length === 0) {
    return null;
  }
  return (
    <Section heading={<Text voice="kicker">{`Frozen random draws (${lines.length})`}</Text>}>
      <Stack gap="field">
        <Text voice="gloss">The random-pick macros this turn rolled, frozen at commit. A swipe or a continue of this reply replays these exact values.</Text>
        <LogViewer lines={lines} maxHeight="scrollSm" what="frozen random draws" />
      </Stack>
    </Section>
  );
}

/** The VOLATILE occurrences the commit baked into the stored body (D129-F) — `{{roll::2d6}} → 7`, in
 *  occurrence order, so a replay walks them positionally exactly as the freeze wrote them. Null/empty ⇒
 *  nothing froze (the common case). */
function MacroFreezesSection({ freezes }: { readonly freezes: VariantWireView["macroFreezes"] }): ReactElement | null {
  if (freezes === null || freezes.length === 0) {
    return null;
  }
  return (
    <Section heading={<Text voice="kicker">{`Frozen volatile macros (${freezes.length})`}</Text>}>
      <Stack gap="field">
        <Text voice="gloss">Rolls, picks and clock reads are baked destructively into the stored text at commit. These are the values that were baked in.</Text>
        <LogViewer
          lines={freezes.map((freeze) => `{{${freeze.name}${freeze.args === undefined ? "" : `::${freeze.args}`}}} → ${freeze.value}`)}
          maxHeight="scrollSm"
          what="frozen volatile macros"
        />
      </Stack>
    </Section>
  );
}

/** The vendor's own scores for the reply's tokens, in order, where the preset asked a route that returns them. Absent when none
 *  were stored: the route returns none, or the preset did not ask. */
function LogprobsSection({ logprobs }: { readonly logprobs: VariantWireView["logprobs"] }): ReactElement | null {
  if (logprobs === null || logprobs.length === 0) {
    return null;
  }
  return (
    <Section heading={<Text voice="kicker">{wireTokenScoresHeading(logprobs.length)}</Text>}>
      <Stack gap="field">
        <Text voice="gloss">Each token of this reply as the model scored it: its chance, then the alternatives it weighed, best first.</Text>
        <LogViewer lines={logprobs.map(logprobLine)} maxHeight="scrollSm" nowrap={true} start="head" what="token scores" />
      </Stack>
    </Section>
  );
}

/** Each listed phrase the native phrase ban cut from this reply, in cut order, with why. The room sees only the count on
 *  the message; the phrases are the host's preset and library text. Absent when the ban cut nothing. */
function WordCutsSection({ cuts, reveal }: { readonly cuts: VariantWireView["wordCuts"]; readonly reveal: boolean }): ReactElement | null {
  if (cuts === null || cuts.length === 0) {
    return null;
  }
  return (
    <Section
      data-slot="wire-word-cuts"
      ref={reveal ? (node): void => node?.scrollIntoView({ block: "start" }) : undefined}
      heading={<Text voice="kicker">{wireWordCutsHeading(cuts.length)}</Text>}
    >
      <Stack gap="field">
        <Text voice="gloss">{WIRE_WORD_CUTS_GLOSS}</Text>
        <LogViewer lines={cuts.map(wordCutLine)} maxHeight="scrollSm" what={WIRE_WORD_CUTS_WHAT} />
      </Stack>
    </Section>
  );
}

/** The three FREEZE-PROVENANCE arms, rendered whether or not a prompt was captured (the greeting-swipe case
 *  carries freezes with a null prompt — see this file's header), then the phrase ban's cuts. */
function WireProvenance({ wire, revealCuts }: { readonly wire: VariantWireView; readonly revealCuts: boolean }): ReactElement {
  const { macroDraws, macroFreezes, rawContent, logprobs, wordCuts } = wire;
  return (
    <>
      <MacroDrawsSection draws={macroDraws} />
      <MacroFreezesSection freezes={macroFreezes} />
      <LogprobsSection logprobs={logprobs} />
      <WordCutsSection cuts={wordCuts} reveal={revealCuts} />
      {rawContent === null ? null : (
        <WireSlabSection
          slab={{
            heading: WIRE_AUTHORED_TEXT_HEADING,
            gloss:
              "What this reply said before the receive transforms and the freeze rewrote it. Absent means no distinct pre-transform text is recorded. Never that the two were identical.",
            text: rawContent,
          }}
        />
      )}
    </>
  );
}

/** The resolved body: the two prompt halves + the injections + the recorded knobs, then the freeze
 *  provenance (which is content-plane, so it outlives a null prompt). */
function WireBody({ wire, revealCuts }: { readonly wire: VariantWireView; readonly revealCuts: boolean }): ReactElement {
  const { prompt, params } = wire;
  if (prompt === null) {
    return (
      <Stack gap="section">
        {/* action={null}: the RAWVIEW inspector's statement of FACT that a variant captured no prompt (an authored, imported or seeded row never ran one; raw provider bytes are not stored at all). There is no next step the host could take, and the dialog's own Close is the only affordance. Ends if captured-prompt backfill ever becomes possible for an existing row. */}
        <EmptyState action={null} icon={<Icon icon={ScrollText} size="lg" />} title={WIRE_NO_PROMPT_TITLE} description={WIRE_NO_PROMPT_DESCRIPTION} />
        <WireProvenance revealCuts={revealCuts} wire={wire} />
      </Stack>
    );
  }
  return (
    <Stack gap="section">
      <Text cap="prose" data-slot="wire-intro" prose={true} voice="gloss">
        The prompt text this reply was generated from, as recorded when it was sent. Not a re-render. It holds the system prose and the in-history injections;
        the chat history rows are not stored here. Host-only: it carries every member's content, the room's hidden spans, and each character's full card.
      </Text>
      {prompt.sendHistory ? null : <Text voice="gloss">History was DISABLED for this turn. The model saw no transcript.</Text>}
      <WireViewer view={wireViewOfVariant({ prompt, params })} />
      <MacroSliceDetail macros={wire.macros ?? undefined} />
      <WireProvenance revealCuts={revealCuts} wire={wire} />
    </Stack>
  );
}

export function VariantWireViewer({ chatId, variantId, open, onOpenChange, revealCuts = false }: VariantWireViewerProps): ReactElement {
  return (
    <ViewerDialog title={WIRE_VIEWER_TITLE} size="lg" popupProps={{ "data-testid": testId("variantWireViewer") }} open={open} onOpenChange={onOpenChange}>
      {/* The read exists only while the dialog is open, so it is never eager per row. A NOT_FOUND is an answer (the typed gone
          arm), not a failure. */}
      {open ? (
        <QueryBoundary
          resetKeys={[chatId, variantId]}
          fallback={<SkeletonRows count={4} />}
          renderError={(error, retry): ReactElement =>
            isNotFound(error) ? (
              // action={null}: the RAWVIEW inspector's NOT_FOUND gone-arm (the message was deleted, so no wire record is left to read) — the member-card-viewer precedent, same species, and the dialog's own Close is the only affordance. Ends if this dialog gains a browse-other-messages affordance the gone arm could point at.
              <EmptyState
                action={null}
                icon={<Icon icon={ScrollText} size="lg" />}
                title={VARIANT_WIRE_GONE_TITLE}
                description="The message was deleted, so there's no wire record left to read."
              />
            ) : (
              <QueryErrorState label={VARIANT_WIRE_READ} onRetry={retry} />
            )
          }
        >
          <LoadedWire chatId={chatId} revealCuts={revealCuts} variantId={variantId} />
        </QueryBoundary>
      ) : null}
    </ViewerDialog>
  );
}

function LoadedWire({
  chatId,
  variantId,
  revealCuts,
}: {
  readonly chatId: ChatId;
  readonly variantId: MessageVariantId;
  readonly revealCuts: boolean;
}): ReactElement {
  const trpc = useTRPC();
  const { data } = useSuspenseQuery(trpc.chat.getVariantWire.queryOptions({ chatId, variantId }));
  return <WireBody revealCuts={revealCuts} wire={data} />;
}
