// RPG scene fields edit in place; closed vocabularies use pickers, never free text.
// Clear is a nullable field write outside the vocabulary group, not a vocabulary member.

import { RPG_WEATHER_TYPES, TIME_OF_DAY } from "@orb/contracts/rpg";
import { NO_VALUE } from "@orb/kit/strings";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Icon, MapPin, X } from "@orb/ui/icons";
import { InlineAction } from "@orb/ui/inline-action";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";
import { JOURNAL_TYPE_LABELS } from "#src/features/rpg/lib/journal-labels.ts";
import { RPG_AMBIENT_TEMPERATURE_LABEL, RPG_AMBIENT_VISIBILITY_LABEL } from "#src/features/rpg/lib/rpg-names.ts";
import { trackerValueName } from "#src/features/rpg/lib/tracker-names.ts";
import { TrackerValue } from "./tracker-value.tsx";

export interface AmbientStripProps {
  readonly location?: string;
  readonly date?: string;
  readonly timeOfDay?: string;
  readonly weather?: string;
  /** The weather's stated temperature (degrees Celsius) and visibility. Both hang off a sky: a strip with no
   *  `weather` offers neither, because a reading with no sky to belong to has nowhere to be written. */
  readonly temperature?: string;
  readonly visibility?: string;
  /** Commit an ambient field — present ⇒ editable; absent ⇒ read-only. `null` is the CLEAR (the store's own
   *  [merge-clear] vocabulary), which is how a closed-vocab field is unset without minting a vocabulary
   *  member for "nothing"; a string is a set. */
  readonly onEditField?: (field: AmbientField, next: string | null) => void;
  /** Optional per-field lock indicator (the-lock-consequence-is-visible) — the feature supplies a
   *  render (the pin + Release) for a field whose hand-edit auto-stamped a lock; `undefined` ⇒ no pin. The
   *  field→lock-path mapping is domain knowledge, so it lives in the caller (this shared block is agnostic). */
  readonly lockSlot?: (field: AmbientField) => ReactNode;
}

const AMBIENT_FIELDS = [
  { key: "location", label: JOURNAL_TYPE_LABELS.location },
  { key: "date", label: "Date" },
  { key: "timeOfDay", label: "Time" },
  { key: "weather", label: "Weather" },
  { key: "temperature", label: RPG_AMBIENT_TEMPERATURE_LABEL },
  { key: "visibility", label: RPG_AMBIENT_VISIBILITY_LABEL },
] as const;

/** The strip's field keys, DERIVED from the row list (never re-spelled). */
type AmbientField = (typeof AMBIENT_FIELDS)[number]["key"];

/** The fields that hang off the weather: they show only while the strip has a sky. */
const WEATHER_DETAIL_FIELDS: ReadonlySet<AmbientField> = new Set<AmbientField>(["temperature", "visibility"]);

/** Which fields are CLOSED vocabularies (⇒ a picker) and which are free text (⇒ an input) — a TOTAL map, so a
 *  new ambient field has to declare which kind of editor it gets rather than silently defaulting to free text. */
const AMBIENT_VOCAB: Readonly<Record<AmbientField, { readonly vocab: readonly string[]; readonly groupLabel: string } | null>> = {
  location: null,
  date: null,
  timeOfDay: { vocab: TIME_OF_DAY, groupLabel: "Time of day" },
  weather: { vocab: RPG_WEATHER_TYPES, groupLabel: "Weather" },
  temperature: null,
  visibility: null,
};

/** The closed-vocab click-to-edit (Tier-0 — a closed vocab is a PICKER, never free text, and never a
 *  RESTING dropdown): static value at rest; click reveals the vocabulary; a pick commits + closes, Escape
 *  closes without commit. An off-vocab value is unconstructable here — which is the whole point for both
 *  axes that use it (`TIME_OF_DAY`, `RPG_WEATHER_TYPES`). */
function AmbientVocabPicker({
  value,
  vocab,
  groupLabel,
  fieldLabel,
  onPick,
}: {
  readonly value: string;
  readonly vocab: readonly string[];
  readonly groupLabel: string;
  readonly fieldLabel: string;
  /** `null` = the host cleared the field (see the module header); a member = the pick. */
  readonly onPick: (label: string | null) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  if (!open) {
    const empty = value === "";
    const restText = empty ? NO_VALUE : value;
    return (
      <InlineAction
        type="button"
        variant="ghost"
        step="label"
        data-slot="tracker-value-rest"
        aria-label={trackerValueName(fieldLabel)}
        onClick={(): void => setOpen(true)}
        reserveEdge={true}
        inset="control"
        textAlign="start"
      >
        <Text as="span" ink={empty ? "muted" : undefined} voice="label">
          {restText}
        </Text>
      </InlineAction>
    );
  }
  return (
    // Escape rides the OUTER row so it still closes from the Clear control, which sits outside the closed
    // vocabulary group (see the module header — the group's arity is a pinned datum).
    <Row
      gap="field"
      align="center"
      wrap={true}
      onKeyDown={(e): void => {
        if (e.key === "Escape") {
          setOpen(false);
        }
      }}
    >
      <Row gap="field" align="center" wrap={true} role="group" aria-label={groupLabel}>
        {vocab.map((label) => (
          <Button
            key={label}
            type="button"
            variant={label === value ? "outline" : "ghost"}
            // A CONTROL SIZE, not `inline`. `inline` is the DISPLAY-AT-REST arm — a datum standing in for prose —
            // and it wears no control box, carrying its touch floor in an OVERFLOWING `::after` instead. In a
            // WRAPPING grid that pseudo is actively harmful: each chip's hit area is taller than the row pitch,
            // so the areas OVERLAP and the row BELOW wins hit-testing. Aiming at one sky and committing a
            // different one is a destructive write to SHARED game state
            // with no visible undo, which is worse than the small target that was reported. A control size
            // fixes both: the box IS the target (≥32px fine / 44px coarse, over WCAG 2.5.8's 24px) and
            // nothing overflows to collide. The height must come from the size axis — it is the sole owner
            // of the box, and a call-site height is both a `ui-size-via-variant` violation and unresolvable
            // against the sealed control token.
            size="sm"
            // The SELECTED member, announced and not merely drawn (side-eye P3): selection was a border
            // only, so a screen reader could not tell which sky is the current one. `aria-pressed` over
            // `radio` semantics because these are buttons that COMMIT on activation and close the picker —
            // a radiogroup would promise arrow-key roving selection that does not exist here.
            aria-pressed={label === value}
            onClick={(): void => {
              if (label !== value) {
                onPick(label);
              }
              setOpen(false);
            }}
          >
            <Text as="span" voice="label" ink="inherit">
              {label}
            </Text>
          </Button>
        ))}
      </Row>
      {/* Offered only when there IS something to clear — an already-empty field showing a clear is a control
          that can do nothing, which is the affordance-lying class this whole strip is written against.
          The label NAMES ITS FIELD, visibly and not just to a screen reader, for two reasons: both pickers
          can be open at once (two buttons called "Clear" is the duplicate-accessible-name defect), and the weather vocabulary CONTAINS the member `clear` — a bare "Clear" verb sitting on
          the same row as the `clear` sky would be a reading a user cannot disambiguate.
          `basis-full` puts it on its OWN line at every width rather than in line with the members: a verb
          rendered as the tenth chip of a nine-member closed set is the set's arity misread, and a separator
          that only works when the row does not wrap is no separator at the 320px context column.
          THE RULE + THE GLYPH are the cold reading: the structure says "not a member", but a control styled
          like the chips under a wrapped `indoors` would still read to the EYE as a tenth one. A hairline
          above it closes the set visually, and the ✕ makes it read as a verb before the words are read. */}
      {value === "" ? null : (
        <Stack floor="line" paddingBlockStart="field">
          <Row divider="top" paddingBlockStart="field">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              width="full"
              justify="start"
              aria-label={`Clear ${fieldLabel.toLowerCase()}`}
              onClick={(): void => {
                onPick(null);
                setOpen(false);
              }}
            >
              <Icon icon={X} size="xs" />
              <Text as="span" ink="muted" voice="label">
                {`Clear ${fieldLabel.toLowerCase()}`}
              </Text>
            </Button>
          </Row>
        </Stack>
      )}
    </Row>
  );
}

/** One field's editor: the closed-vocab picker, the free-text input, or (read-only) static text. */
function AmbientFieldControl({
  fieldKey,
  label,
  value,
  onEditField,
}: {
  readonly fieldKey: AmbientField;
  readonly label: string;
  readonly value: string | undefined;
  readonly onEditField: ((field: AmbientField, next: string | null) => void) | undefined;
}): ReactElement {
  if (onEditField === undefined) {
    return (
      <Text as="span" numeric={true} truncate={true} voice="label">
        {value}
      </Text>
    );
  }
  const closed = AMBIENT_VOCAB[fieldKey];
  if (closed !== null) {
    // Tier-0: a closed vocab (the six `TIME_OF_DAY` labels · the eight weather states) is a
    // click-to-edit PICKER, never a free-text field and never a resting dropdown.
    return (
      <AmbientVocabPicker
        value={value ?? ""}
        vocab={closed.vocab}
        groupLabel={closed.groupLabel}
        fieldLabel={label}
        onPick={(picked): void => onEditField(fieldKey, picked)}
      />
    );
  }
  return (
    <TrackerValue
      ariaLabel={trackerValueName(label)}
      display={value ?? ""}
      placeholder={NO_VALUE}
      onEdit={(next): void => onEditField(fieldKey, next)}
      // Content-sized, capped: `width="auto"` hugs the value so a short one ("the ford") is a
      // compact input and pairs pack 2+ per row, and a long location stays inside the wrapping card.
      width="auto"
    />
  );
}

/** The scene's where/when strip (mode-agnostic scene DATA). Hand-editable; empty fields omit. */
export function AmbientStrip({ location, date, timeOfDay, weather, temperature, visibility, onEditField, lockSlot }: AmbientStripProps): ReactElement {
  const values: Readonly<Record<AmbientField, string | undefined>> = { location, date, timeOfDay, weather, temperature, visibility };
  return (
    <Card>
      <Row gap="block" align="center" wrap={true} data-slot="ambient-strip">
        <Icon icon={MapPin} size="sm" label="Scene" />
        {AMBIENT_FIELDS.map(({ key, label }) => {
          const value = values[key];
          if ((value === undefined && onEditField === undefined) || (weather === undefined && WEATHER_DETAIL_FIELDS.has(key))) {
            return null;
          }
          return (
            // Each pair packs inline (the mock's `flex-wrap; align:baseline` compact card): a label + a
            // content-sized value/input, so 2+ pairs share a row rather than one-per-line (the owner
            // density ruling). `min-w-0` lets a long location value truncate/shrink instead of
            // forcing a full-width row.
            <Row key={key} gap="field" align="baseline" minWidth="shrinks">
              <Text as="span" ink="muted" className="shrink-0" voice="label">
                {label}
              </Text>
              <AmbientFieldControl fieldKey={key} label={label} value={value} onEditField={onEditField} />
              {lockSlot?.(key)}
            </Row>
          );
        })}
      </Row>
    </Card>
  );
}
