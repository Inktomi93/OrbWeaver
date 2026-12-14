// The Prose settings SECTION (PROSE-1 S2) — the edit surface for every model-facing prose slot whose
// override lives in `UserSettings.prose`: the chat side-generation prompts (arbiter · compaction · memory
// digest/consolidation · the anchor-identity lead-in), the group-round framing, the `/autobg` quiet
// pick, discovery's three library-semantics prompts, and the imagery instructions (the per-mode extraction and
// caption prompts and the negative base). Registering `prose` in
// `USER_SETTINGS_SECTIONS` and landing this surface is ONE commit by law (D107 arm B — the section tuple is
// the editor's door, and a door with no writer is a dead switch).
//
// A settings-SECTION CONTRIBUTION at the `chat-behavior` anchor owned by features/chat (D114 reader-owns:
// chat is the reader of most of the slots and of the image-prompt instructions it composes; the
// registry itself is cross-domain contracts data, so no other feature has a stronger claim, and D120 forbids
// growing features/config — it owns the SHELL, never the knobs).
//
// The three affordances, identical to guided actions: the shipped default GHOSTS as
// the field placeholder (empty field = using the built-in, byte-identical), a Default/Customized footer
// carries the warn-never-block required-macro lint, and reset = clear the field (the write sends the leaf
// `null`, so removing an override actually removes it). Plus the stale affordance: an override authored
// against an older slot version offers "Use the new default" (clears) or "Keep mine" (re-stamps
// `baseVersion` through a ONE-key patch — any ordinary edit re-stamps too, so this is the no-edit path).

import type { ProseFooterState, ProseOverride, ProseOverrides, ProseSlotId } from "@orb/contracts/prose";
import { PROSE_MAX_CHARS, PROSE_SLOTS } from "@orb/contracts/prose";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Grid, Row, Section, Stack } from "@orb/ui/layout";
import type { MacroSuggestion } from "@orb/ui/macro-textarea";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { DestructiveAction, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { CAPPED_FIELD_MAX_ROWS } from "#forms";
import type { AutosaveSession } from "#forms/editor";
import { CappedFieldCounter, createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { KEEP_MINE_NAME, PROSE_COUNTER_AT, proseFooterState } from "#lib";
import { useUpdateProse } from "../hooks/use-chat-settings-mutations.ts";
import { PROSE_RESET_NAME, PROSE_USE_NEW_WORDING_NAME } from "../lib/chat-settings-names.ts";
import { USER_PROSE_SLOT_IDS } from "../lib/prose.ts";
import {
  keepProsePatch,
  PROSE_SETTINGS_SUBCATEGORY,
  projectProseForm,
  proseFieldName,
  toProsePatch,
  validateProseLengths,
} from "../lib/prose-settings-model.ts";

/** The form bag + the patch shape as LOCAL aliases off the model's own return types (D120: an exported
 *  patch/form alias breaks §7.4 — the shape has ONE home, the function that builds it). */
type ProseForm = ReturnType<typeof projectProseForm>;

// The validator REFUSES a write it cannot make survive (see `validateProseLengths`): an over-cap override
// self-heals to absent on the way in, so saving it would delete the host's wording rather than reject it.
// `isValid` is the seam the autosave factory's save driver AND its teardown flush both gate on.
const ProseAutosaveForm = createAutosaveEntityForm<ProseForm>({
  defaultValues: projectProseForm({}),
  options: {
    validators: {
      onDynamic: ({ value }: { value: ProseForm }): { fields: Record<string, string> } | undefined => validateProseLengths(value),
    },
  },
});

/** One row per user, so a fixed entity key. */
const PROSE_ENTITY_ID = "prose-settings";

/** Every editable slot is `macros:"none"` — the only tokens that DO anything are the slot's own
 *  pre-substitution ones (`{{name}}`, `{{note}}`), spliced by the caller as a plain replace. Offering the
 *  general macro catalogue here would promise a resolution that never runs.
 *
 *  MACU-2 EXEMPTION (owner ruling 2026-08-03: the macro plane goes everywhere macros WORK — nowhere else).
 *  Re-verified against the slot TABLE, not just this comment: of the 28 `PROSE_SLOTS` rows, all 11
 *  `macros:"full"` slots are `home:"preset"` (edited in the preset editor, which already composes the user
 *  plane through `PresetMacroSuggestions`), and every slot THIS section edits — `USER_PROSE_SLOT_IDS`, the
 *  `home:"user"` set — is `macros:"none"`, i.e. the bytes ship verbatim, braces and all. There is no server
 *  change that would make a user macro resolve here short of changing a slot's declared macro MODE, which is
 *  a PROSE-1 product decision about what those bytes mean to the summarizers/memory/arbiter that read
 *  them — not a client wiring gap. */
function slotSuggestions(id: ProseSlotId): readonly MacroSuggestion[] {
  const cached = slotSuggestionsById.get(id);
  if (cached !== undefined) {
    return cached;
  }
  const built = PROSE_SLOTS[id].requiredMacros.map((macro) => ({
    name: macro.replaceAll(/[{}]/gu, ""),
    category: "slot",
    description: "Replaced with this slot's own value when the prompt is built.",
  }));
  slotSuggestionsById.set(id, built);
  return built;
}

/** One list per slot for the page's life: the field takes the array by identity, so a fresh one per render re-runs its completion. */
const slotSuggestionsById = new Map<ProseSlotId, readonly MacroSuggestion[]>();

/** The Prose section body — mounted at the chat-behavior pane's contributed-sections anchor. */
export function ProseSettingsSection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={4} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your prose overrides" onRetry={retry} />}
    >
      <ProseFormBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function ProseFormBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const update = useUpdateProse({ trpc, invalidation });
  const stored: ProseOverrides = data.config.prose;

  const save = (values: ProseForm): Promise<unknown> => update.mutateAsync({ section: "prose", patch: toProsePatch(values) });
  // "Keep mine" — the ONE key-minimal write outside the form. The text is unchanged, so the
  // autosave driver has nothing to fire; re-stamping `baseVersion` to the current slot version is what
  // dismisses the stale chip, and it must not touch any other slot's stored override.
  const keepMine = (id: ProseSlotId, text: string): void => {
    update.mutate({ section: "prose", patch: keepProsePatch(id, text) });
  };

  return (
    <ProseAutosaveForm entityId={PROSE_ENTITY_ID} serverValues={projectProseForm(stored)} save={save}>
      {(session): ReactElement => <ProseBody anchorId={anchorId} sectionId={sectionId} session={session} stored={stored} onKeepMine={keepMine} />}
    </ProseAutosaveForm>
  );
}

interface ProseBodyProps {
  readonly anchorId: string;
  readonly sectionId: string;
  readonly session: AutosaveSession<ProseForm>;
  readonly stored: ProseOverrides;
  readonly onKeepMine: (id: ProseSlotId, text: string) => void;
}

function ProseBody({ anchorId, sectionId, session, stored, onKeepMine }: ProseBodyProps): ReactElement {
  const { form, saveState, retrySave } = session;
  return (
    <Section container={true} divider={true} heading={PROSE_SETTINGS_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="block">
        <Text voice="gloss" prose={true} cap="prose">
          The wording the app sends to a model on your behalf: summarizers, the memory writer, and the group turn arbiter. Leave a field blank to use the
          built-in wording (shown as the placeholder). In a shared room, the host's wording is the one that runs. The framings that wrap a turn's own prompt
          (the note frames, the continuation cue, and the group-round nudges) live with your preset's templates, not here.
        </Text>
        <Grid cols="auto" gap="field">
          {USER_PROSE_SLOT_IDS.map((id) => (
            <ProseCard key={id} form={form} id={id} onKeepMine={onKeepMine} stored={stored[id]} />
          ))}
        </Grid>
        <SectionSaveStatus id={sectionId} state={saveState} onRetry={retrySave} />
      </Stack>
    </Section>
  );
}

interface ProseCardProps {
  readonly form: AutosaveSession<ProseForm>["form"];
  readonly id: ProseSlotId;
  readonly stored: ProseOverride | undefined;
  readonly onKeepMine: (id: ProseSlotId, text: string) => void;
}

function ProseCard({ form, id, stored, onKeepMine }: ProseCardProps): ReactElement {
  const slot = PROSE_SLOTS[id];
  const name = proseFieldName(id);
  const clear = (): void => {
    form.setFieldValue(name, "");
  };
  return (
    <Card>
      <Stack gap="field" role="group" aria-label={slot.title}>
        <form.AppField name={name}>
          {(field): ReactElement => (
            // THE CAP, off the contract constant (never a re-spelled 4000). Without it this field authored a
            // value whose only possible fate was to VANISH: `proseOverridesSchema` heals an over-cap override
            // to absent, so the write "succeeded" and the shipped default rode in place of the host's words.
            // The attribute blocks typing and truncates a paste; an already-stored over-cap value is left
            // rendered in full, and `validateProseLengths` refuses its save through this field's own error.
            <field.MacroField
              label={slot.title}
              description={slot.fires}
              suggestions={slotSuggestions(id)}
              placeholder={slot.text}
              rows={3}
              maxLength={PROSE_MAX_CHARS}
              // …AND THE CEILING, the half the cap was missing (side-eye PROSE-LIMIT P1). `field-sizing:
              // content` grows without bound, so the already-stored over-cap value this card exists to refuse
              // rendered as a 2333px box in a 720px viewport — pushing this field's own counter, its error and
              // the section's save status ~900px below the fold. The refusal was invisible on exactly the card
              // it was about, and (P2) a 2255px card dragged its grid-row sibling to ~1850px of empty.
              maxRows={CAPPED_FIELD_MAX_ROWS}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state): string => state.values[name] ?? ""}>
          {(value): ReactElement => (
            <ProseCardFooter
              length={value.length}
              footer={proseFooterState(id, value, stored)}
              onKeepMine={(): void => {
                onKeepMine(id, value);
              }}
              onUseDefault={clear}
            />
          )}
        </form.Subscribe>
      </Stack>
    </Card>
  );
}

interface ProseCardFooterProps {
  readonly footer: ProseFooterState;
  /** The RAW field length — the counter mirrors what the box holds, keystroke for keystroke. */
  readonly length: number;
  readonly onUseDefault: () => void;
  readonly onKeepMine: () => void;
}

/** Default/Customized + the warn-never-block lints + the stale pair. Both stale actions are one click
 *  and neither is automatic — a revised default never lands behind a host's back, and a host is never
 *  silently left on a stale copy.
 *
 *  Plus the length COUNTER, quiet until `PROSE_COUNTER_AT` of the cap (the shared `hint-editor` grammar), so
 *  an author sees the ceiling coming rather than hitting a silent wall at `maxLength`. It is the SHARED
 *  `CappedFieldCounter` rather than a local spelling: this counter and the preset drill-in's had already
 *  drifted (both stayed muted grey while sitting beside their own red refusal — side-eye PROSE-LIMIT P3),
 *  and one home is what makes "danger-toned once it is over" true on both surfaces at once.
 *
 *  NO over-cap badge here, deliberately — unlike the preset Templates drill-in, which carries one. That
 *  surface writes `prose` as a whole record at one path (a slot id contains dots, which TanStack reads as a
 *  value path), so it has no bound field to hang a validation error on and must state the block itself.
 *  Here every card IS a bound `<Field>`, so `validateProseLengths` keys its message by field name and the
 *  field renders it with the `aria-invalid`/`aria-describedby` wiring a hand-rolled badge cannot match.
 *  Adding a badge as well would say one thing twice, one of them without the a11y. */
function ProseCardFooter({ footer, length, onUseDefault, onKeepMine }: ProseCardFooterProps): ReactElement {
  return (
    <Stack gap="field">
      <Row gap="field" align="center">
        <Text voice="gloss">{footer.isDefault ? "Using the built-in wording" : "Customized"}</Text>
        {footer.isDefault ? null : (
          <DestructiveAction
            confirm={{
              confirmLabel: PROSE_RESET_NAME,
              description: "Your wording for this slot is replaced by the built-in text.",
              title: "Reset to the built-in wording?",
            }}
            onConfirm={onUseDefault}
            trigger={
              <Button variant="ghost" size="sm">
                {PROSE_RESET_NAME}
              </Button>
            }
          />
        )}
        <CappedFieldCounter counterAt={PROSE_COUNTER_AT} length={length} max={PROSE_MAX_CHARS} />
      </Row>
      {footer.missing.length > 0 ? (
        <Row gap="field" align="center">
          {footer.missing.map((token) => (
            <Badge key={token} tone="warning" size="sm">
              Missing {token}
            </Badge>
          ))}
        </Row>
      ) : null}
      {footer.stale ? (
        <Row gap="field" align="center" wrap={true}>
          <Badge tone="warning" size="sm" whitespace="normal" cap="fit">
            The built-in wording was updated
          </Badge>
          <Button variant="ghost" size="sm" wrap={true} onClick={onUseDefault}>
            {PROSE_USE_NEW_WORDING_NAME}
          </Button>
          <Button variant="ghost" size="sm" wrap={true} onClick={onKeepMine}>
            {KEEP_MINE_NAME}
          </Button>
        </Row>
      ) : null}
    </Stack>
  );
}
