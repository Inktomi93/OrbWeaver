// The live-themed greeting bubble. `greetings[0]` (or the active alternate) renders through
// `@orb/ui/markdown` inside a `<ThemeScope>` painted with the card-embeddable part of this character's
// `themeOverride`. Alternates
// are in-bubble pill-tabs. "Edit" swaps the read-only preview for a `MacroTextarea` on the same field.
// The spoiler-blur eye toggle CSS-blurs the preview only — never the edit textarea.

import type { ThemeOverride } from "@orb/contracts/theme";
import { cardEmbeddableSubset } from "@orb/contracts/theme";
import { stripStyleElements } from "@orb/kit/content";
import type { CharacterId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Icon, Pencil, Plus, Trash, WandSparkles } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { MacroTextarea } from "@orb/ui/macro-textarea";
import { Markdown } from "@orb/ui/markdown";
import { MessageBubble } from "@orb/ui/message-bubble";
import { Spoiler } from "@orb/ui/spoiler";
import { Switch } from "@orb/ui/switch";
import { Text } from "@orb/ui/text";
import { ThemeScope } from "@orb/ui/theme-scope";
import { Toggle } from "@orb/ui/toggle";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { useColorQuotedSpeech, usePromptMacroSuggestions } from "#data";
import type { AppFormInstance } from "#forms/editor";
import { macroFieldHelper, macroFieldInvalid } from "#forms/editor";
import { CARD_COLLECTION_LABELS, DIALOG_VERBS, notify } from "#lib";
import { useRovingChipFocus } from "../hooks/use-roving-chip-focus.ts";
import type { CharacterCardFormValues } from "../lib/character-card-form-model.ts";
import {
  ADD_GREETING_NAME,
  FIRST_GREETING_ALWAYS_SHOWN_NOTE,
  GREETING_EDIT_NAME,
  GREETING_STUDIO_NAME,
  greetingOrdinalLabel,
  REMOVE_GREETING_NAME,
} from "../lib/greeting-copy.ts";
import { GreetingStudio } from "./greeting-studio.tsx";

type CardForm = AppFormInstance<CharacterCardFormValues>;

export interface CharacterGreetingPreviewProps {
  readonly characterId: CharacterId;
  readonly form: CardForm;
  /** THIS character's raw theme override (immediate-commit — server truth). The preview boundary projects
   *  it to card-embeddable fields; `null` ⇒ inherit the ambient theme. */
  readonly themeOverride: ThemeOverride | null;
  /** The RESOLVED render-trust for this character's own content (§6.1 preview) — the deployment floor
   *  combined with this card's override (`usePreviewRenderPolicy`), never the raw `trustHtml` column: an
   *  INHERIT card takes the floor's answer, which is what the reader will actually get. */
  readonly trusted: boolean;
  /** The resolved external-media verdict for this character's content, from the same combine as `trusted`. */
  readonly allowExternalMedia: boolean;
  /** §6.1 spoiler eye — blurs the preview text (never the edit textarea). */
  readonly spoilerBlur: boolean;
  /** The greeting the hero is previewing (drives the §6.5 total token count — lifted to the body). */
  readonly activeIndex: number;
  readonly onActiveIndexChange: (index: number) => void;
  /** The greeting studio's generated text under review, or `null`. The hero band owns it. */
  readonly studioPreview: string | null;
  readonly onStudioPreviewChange: (preview: string | null) => void;
}

/** The greeting-TEXT field path for the active alternate — the array-element key the TanStack Field binds. */
function greetingName(index: number): `greetings[${number}].text` {
  return `greetings[${index}].text`;
}

/** The per-greeting group-only flag field path (the group-chat-only toggle binds it). */
function greetingGroupOnlyName(index: number): `greetings[${number}].groupOnly` {
  return `greetings[${index}].groupOnly`;
}

export function CharacterGreetingPreview(props: CharacterGreetingPreviewProps): ReactElement {
  const { form, activeIndex, onActiveIndexChange } = props;
  const [editing, setEditing] = useState(false);

  return (
    <form.Subscribe selector={(s): CharacterCardFormValues["greetings"] => s.values.greetings}>
      {(greetings): ReactElement => {
        // Clamp a stale active index (an alternate was just removed) — a render derivation, never an effect.
        const index = Math.min(activeIndex, Math.max(0, greetings.length - 1));
        return (
          <Stack gap="row" data-slot="character-greeting">
            <GreetingPills count={greetings.length} activeIndex={index} onSelect={onActiveIndexChange} />
            <GreetingBody {...props} index={index} editing={editing} />
            <GreetingActions
              characterId={props.characterId}
              form={form}
              index={index}
              greetingCount={greetings.length}
              editing={editing}
              baseGreeting={greetings[index]?.text ?? ""}
              trusted={props.trusted}
              allowExternalMedia={props.allowExternalMedia}
              onActiveIndexChange={onActiveIndexChange}
              studioPreview={props.studioPreview}
              onStudioPreviewChange={props.onStudioPreviewChange}
              onToggleEdit={(): void => setEditing((e) => !e)}
              onStartAlternate={(nextIndex): void => {
                onActiveIndexChange(nextIndex);
                setEditing(true);
              }}
            />
          </Stack>
        );
      }}
    </form.Subscribe>
  );
}

/** THE OPENING PILL'S own spelling — the roving group matches its items by it and the CTs address them by
 *  it, so the strip and its keyboard model can never name two different things. */
const OPENING_PILL_SELECTOR = '[data-slot="greeting-opening"]';

/**
 * The "Opening 1 / 2 / …" strip (rendered only for a multi-greeting card) — the control that decides which
 * greeting the bubble below is showing.
 *
 * IT IS THE RATIFIED TOOLBAR IDIOM (#112), COPIED FROM THE CONTEXT PANE (#1132, side-eye 2026-09-02 F2). It
 * shipped as four bare `<Button>`s and MEASURED that way it announced nothing at all: no `role`, no
 * `aria-pressed`/`aria-selected`/`aria-current` on any of the four, `tabIndex 0` on every one (four stops, no
 * arrow arm) — and the ONLY paint separating the active pill from the other three was `secondary`'s 1px
 * border, which composites to **1.189:1** over the bubble's backdrop against WCAG 1.4.11's 3:1 floor for a
 * state indicator. Neither a sighted nor a screen-reader user could tell which opening was showing.
 *   · the STRIP is `role="toolbar"` + `aria-label="Greetings"` — a named set of related controls, ONE tab
 *     stop, arrows inside it (`useRovingChipFocus`, the same model the tag cloud takes).
 *   · the ACTIVE pill carries `aria-current="true"`, so a strip's state is a claim, not a colour; the other
 *     three claim nothing.
 *   · the SELECTED PAINT is Button's ratified `selection="on"` — the shared selected fill, identical to
 *     Toggle's `data-pressed` skin, so a selected opening and a selected tag chip are ONE reading. A FILL,
 *     not a hairline, which is what clears the non-text floor; no new token is minted here (a colour for
 *     this state would be a vault change, not a feature's call).
 * ACTIVATION IS ON CLICK/ENTER, never on focus: arrows move the stop, the press selects. The panel under the
 * strip re-renders a whole themed markdown bubble, and a keyboard user crossing four pills must not mount
 * four of them on the way to the one they want (the context rail's own measured ruling).
 */
function GreetingPills({
  count,
  activeIndex,
  onSelect,
}: {
  readonly count: number;
  readonly activeIndex: number;
  readonly onSelect: (index: number) => void;
}): ReactElement | null {
  const roving = useRovingChipFocus(count, OPENING_PILL_SELECTOR);
  if (count <= 1) {
    return null;
  }
  return (
    // The strip WRAPS at a narrow pane, so both axes walk the same linear order — APG's own allowance for a
    // wrapping toolbar (the hook's header carries the reasoning).
    <Row
      aria-label={CARD_COLLECTION_LABELS.greetings}
      wrap={true}
      gap="field"
      onFocus={roving.onFocus}
      onKeyDown={roving.onKeyDown}
      role="toolbar"
      align="center"
    >
      {Array.from({ length: count }, (_, i) => (
        <Button
          aria-current={i === activeIndex ? "true" : undefined}
          data-slot="greeting-opening"
          // biome-ignore lint/suspicious/noArrayIndexKey: greetings are positional alternates with no stable id (an ST card array) — the index IS the identity (§6.1 "Opening N").
          key={i}
          variant="ghost"
          onClick={(): void => onSelect(i)}
          selection={i === activeIndex ? "on" : "none"}
          size="sm"
          tabIndex={i === roving.activeIndex ? 0 : -1}
          type="button"
        >
          {greetingOrdinalLabel(i + 1)}
        </Button>
      ))}
    </Row>
  );
}

/** The preview (themed Markdown, spoiler-aware) OR the raw edit textarea + token counter for one greeting. */
function GreetingBody({
  form,
  themeOverride,
  trusted,
  allowExternalMedia,
  spoilerBlur,
  index,
  editing,
}: CharacterGreetingPreviewProps & {
  readonly index: number;
  readonly editing: boolean;
}): ReactElement {
  // QUOTE-1: the preview bubble is the greeting AS THE CHAT WILL SHOW IT — same `--color-dialogue` tint
  // (the character's own `dialogueColor` override wins through the `ThemeScope` below, as in a chat row).
  const colorQuotes = useColorQuotedSpeech();
  // MACU-2 — a greeting is assembled through the per-turn macro registry like any other card field, so the
  // completion catalog is the builtins UNION the active preset's user macros.
  const suggestions = usePromptMacroSuggestions();
  const cardTheme = themeOverride === null ? {} : cardEmbeddableSubset(themeOverride);
  if (editing) {
    return (
      <Stack gap="field">
        <form.Field name={greetingName(index)}>
          {(field): ReactElement => (
            <MacroTextarea
              aria-label={greetingOrdinalLabel(index + 1)}
              value={field.state.value}
              onChange={(next): void => field.handleChange(next)}
              onBlur={field.handleBlur}
              suggestions={suggestions}
              helper={macroFieldHelper(field.state.value, suggestions)}
              invalid={macroFieldInvalid(field.state.value, suggestions)}
              rows={5}
              placeholder="The character's first message…"
            />
          )}
        </form.Field>
      </Stack>
    );
  }
  return (
    <form.Subscribe selector={(s): string => s.values.greetings[index]?.text ?? ""}>
      {(active): ReactElement => (
        <ThemeScope tokens={cardTheme}>
          {/* The editor's column stays wide for its controls; the greeting is prose and reads at the prose measure. */}
          <Stack cap="prose">
            <MessageBubble ownSlot="character-greeting-bubble" messageRole="assistant">
              <Spoiler gap="row" concealed={spoilerBlur}>
                {active.trim() === "" ? (
                  <Text voice="quiet">No first message yet.</Text>
                ) : (
                  <Markdown trust={trusted ? "trusted" : "untrusted"} mode="static" colorQuotes={colorQuotes} allowExternalMedia={allowExternalMedia}>
                    {stripStyleElements(active)}
                  </Markdown>
                )}
              </Spoiler>
            </MessageBubble>
          </Stack>
        </ThemeScope>
      )}
    </form.Subscribe>
  );
}

/** Add-opening / remove-alternate / edit-toggle row + the greeting studio (audit §3) toggled inline. */
function GreetingActions({
  characterId,
  form,
  index,
  greetingCount,
  editing,
  baseGreeting,
  trusted,
  allowExternalMedia,
  onActiveIndexChange,
  onToggleEdit,
  onStartAlternate,
  studioPreview,
  onStudioPreviewChange,
}: {
  readonly characterId: CharacterId;
  readonly form: CardForm;
  readonly index: number;
  readonly greetingCount: number;
  readonly editing: boolean;
  readonly baseGreeting: string;
  readonly trusted: boolean;
  readonly allowExternalMedia: boolean;
  readonly onActiveIndexChange: (index: number) => void;
  readonly onToggleEdit: () => void;
  readonly onStartAlternate: (nextIndex: number) => void;
  readonly studioPreview: string | null;
  readonly onStudioPreviewChange: (preview: string | null) => void;
}): ReactElement {
  const [studioOpen, setStudioOpen] = useState(false);
  const addOpeningRef = useRef<HTMLButtonElement>(null);
  const editLabel = editing ? DIALOG_VERBS.done : GREETING_EDIT_NAME;
  return (
    // The group-only toggle (or its Opening-1 absence note) rides its OWN row above the action cluster —
    // it's an ATTRIBUTE of the greeting, not an action. Keeping it out of the `justify-end` button Row is
    // also what fixes the phone-width blowout: an `mr-auto` child inside a no-wrap `justify-end` row is
    // pushed to negative x when the four children overflow a ~320-414px width (side-eye V3 P0).
    <Stack gap="field" data-slot="character-greeting-actions">
      <GreetingAttributeRow form={form} index={index} greetingCount={greetingCount} />
      <Row gap="field" align="center" wrap={true} justify="end">
        {editing && index > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            wrap={true}
            onClick={(): void => {
              // The D78 store-subscription driver persists structural array ops (removeFieldValue routes
              // through setFieldValue) — no call-site flush (D78).
              form.removeFieldValue("greetings", index).catch(() => notify.error("Couldn't remove the greeting."));
              onActiveIndexChange(Math.max(0, index - 1));
              // This Remove button unmounts when the new active greeting is the solo first message, dropping
              // focus to <body> (no SR announcement on a destructive act — side-eye #6). Move focus to the
              // always-present Add button now, so it is never on the button that is about to go.
              addOpeningRef.current?.focus();
            }}
          >
            <Icon icon={Trash} size="sm" />
            {REMOVE_GREETING_NAME}
          </Button>
        ) : null}
        <Button
          ref={addOpeningRef}
          type="button"
          size="sm"
          variant="ghost"
          wrap={true}
          onClick={(): void => {
            // The D78 store-subscription driver persists the structural push (pushFieldValue routes through
            // setFieldValue) — no call-site flush (D78). The new slot then
            // autosaves its content on the first keystroke.
            form.pushFieldValue("greetings", { text: "" });
            onStartAlternate(greetingCount);
          }}
        >
          <Icon icon={Plus} size="sm" />
          {ADD_GREETING_NAME}
        </Button>
        <Toggle size="sm" wrap={true} pressed={editing} onPressedChange={onToggleEdit}>
          <Icon icon={Pencil} size="sm" />
          {editLabel}
        </Toggle>
        <Toggle
          size="sm"
          wrap={true}
          pressed={studioOpen}
          onPressedChange={(open): void => {
            setStudioOpen(open);
            // Closing the studio takes a preview still under review with it.
            if (!open) {
              onStudioPreviewChange(null);
            }
          }}
        >
          <Icon icon={WandSparkles} size="sm" />
          {GREETING_STUDIO_NAME}
        </Toggle>
      </Row>
      {studioOpen ? (
        // The greeting studio (audit §3): accept appends the result as a NEW alternate (the original is
        // preserved — the source's swipe semantics, but durable on the card). The push routes through the
        // D78 store-subscription driver (autosaves through character.update), then jumps to the new opening.
        // The explainer distinguishes rewriting the current greeting from generating a new one.
        <Stack gap="row">
          {/* A SENTENCE, so it takes `gloss` + the `prose` length modifier (#573) rather than the raw
              label/muted pair: `prose` lifts gloss's micro step to `label` — the step this line already
              had — and relaxes the leading, which is the whole reason the modifier exists. */}
          <Text cap="prose" prose={true} voice="gloss">
            Rewrite this greeting or make a new one. The result is saved to the character card.
          </Text>
          <GreetingStudio
            characterId={characterId}
            baseGreeting={baseGreeting}
            preview={studioPreview}
            onPreviewChange={onStudioPreviewChange}
            trusted={trusted}
            allowExternalMedia={allowExternalMedia}
            onAccept={(text): void => {
              form.pushFieldValue("greetings", { text });
              onStartAlternate(greetingCount);
              setStudioOpen(false);
            }}
          />
        </Stack>
      ) : null}
    </Stack>
  );
}

/** The greeting's own "attribute" line above the action cluster: the group-only toggle on an alternate, or —
 *  when other openings exist — a one-liner explaining why the flag is absent on the always-shown first
 *  message (side-eye #4). A single first-message card shows nothing here. */
function GreetingAttributeRow({
  form,
  index,
  greetingCount,
}: {
  readonly form: CardForm;
  readonly index: number;
  readonly greetingCount: number;
}): ReactElement | null {
  if (index > 0) {
    return <GreetingGroupOnlyToggle form={form} index={index} />;
  }
  if (greetingCount > 1) {
    // A REAL SENTENCE (side-eye 2026-09-02 nit 19). It read "The first opening is always shown; mark
    // alternates group-chats-only." — a second clause with no subject and no referent a reader could act on.
    // The fact it is trying to state is that THIS row has no toggle because the first opening is not
    // optional, and that the toggle lives on the alternates.
    return (
      <Text voice="gloss" prose={true} cap="prose">
        {FIRST_GREETING_ALWAYS_SHOWN_NOTE}
      </Text>
    );
  }
  return null;
}

/** The per-alternate "group chats only" flag (folded ST `group_only_greetings`). A labeled Switch bound to
 *  `greetings[i].groupOnly`; the autosave driver persists the flag like any other field. Rides its OWN row
 *  (not a `justify-end` action) so it reads as an attribute OF this greeting AND can't be pushed off-canvas
 *  at phone widths. The Field names the switch and forwards a label click onto it. */
function GreetingGroupOnlyToggle({ form, index }: { readonly form: CardForm; readonly index: number }): ReactElement {
  return (
    <form.Field name={greetingGroupOnlyName(index)}>
      {(field): ReactElement => (
        <Field label="Group chats only" orientation="inline">
          <Switch checked={field.state.value === true} onCheckedChange={(on): void => field.handleChange(on)} />
        </Field>
      )}
    </form.Field>
  );
}
