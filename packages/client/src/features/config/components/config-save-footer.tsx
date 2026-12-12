// The Settings CONTENT pane's ONE aggregate save-status footer (SET-SEAMS §3, S3 — the settings shell's,
// re-homed under the config host with the group whose sections report into it). Sections REPORT their save
// lifecycle into the transient status store; this reads the fold (error > blocked > unsaved > saving > saved) and
// renders it once below the pane column, so a decomposed pane shows ONE honest "Saved" instead of N stacked footers.
//
// `blocked` (a section whose invalid field is HOLDING its write) is a locate arm too, and it is the one this
// footer was actively lying about: a hosted section renders no inline status, so "Saved" was the only thing on screen while an over-cap prose override refused to save.
// `unsaved` (a VALID draft waiting on its section's explicit Save) is the other locate arm: the same lie by the other road, with different copy because nothing needs a fix.
//
// READ-ONLY by ruling (D41): retry belongs to the session that owns the edit, so on `error` this offers to
// JUMP to the failing section (which renders its own inline retry at its anchor) — never a retry-all.
// Nothing reported ⇒ renders NOTHING, so a pane whose sections don't report is byte-identical to before.
//
// IT SPEAKS AT THE READING STEP, NOT THE SMALLEST ONE (F25). Every arm used to be the `gloss` voice
// 10.5px, muted, the bottom of the type ramp — for the sentence that says whether the thing you just
// changed is SAFE. `label` is the step for a fact you are meant to read (13px, foreground), and it is one
// voice across all three arms so the receipt does not shrink when it turns out to be good news. The
// ALIGNMENT half of the same finding is the column's, not this component's: `config-content-surface.tsx`
// now puts the scroller and this row on ONE inline grid, so the receipt lands under the content it is
// about instead of 24px outside it.

import { Button } from "@orb/ui/button";
import { Row } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { AriaRole, ReactElement, ReactNode } from "react";
import { AUTOSAVE_NOT_SAVED_TEXT, AUTOSAVE_SAVED_TEXT } from "#forms/editor";
import {
  selectConfigSub,
  useAggregateSaveStatus,
  useBlockedSaveSections,
  useConfigSectionRegistry,
  useErroredSaveSections,
  useUnsavedSaveSections,
} from "#state";
import { configSectionsNeedFixText, configSectionsWaitingText } from "../lib/config-control-names.ts";

/** Can a failing section's jump actually LAND? Every reporter used to be a registered section contribution,
 *  so the locator always resolved; a `surface`-mode group can report too (Connections → Model roles), and
 *  its id is not in the section registry — a jump would silently no-op and "Show me" would be a button that
 *  does nothing. The footer asks the registry itself. */
function useSectionLocator(): {
  readonly canJumpToSection: ReturnType<typeof useConfigSectionRegistry>["has"];
  readonly onJumpToSection: (sectionId: string) => void;
} {
  const registry = useConfigSectionRegistry();
  return {
    canJumpToSection: (sectionId: string): boolean => registry.has(sectionId),
    onJumpToSection: (sectionId: string): void => {
      if (!registry.has(sectionId)) {
        return;
      }
      const contribution = registry.get(sectionId);
      selectConfigSub(contribution.anchor, contribution.nav.id);
    },
  };
}

/** The locate arm both attention states share: a sentence + the "Show me" that lands on the section. The
 *  sentence CLOSES itself when there is no landable target ("." instead of "—"), so it never trails into a
 *  button that isn't there — the em-dash is a promise the affordance keeps. */
function LocateRow({
  children,
  role,
  sectionId,
  canJumpToSection,
  onJumpToSection,
}: {
  readonly children: ReactNode;
  readonly role: Extract<AriaRole, "alert" | "status">;
  readonly sectionId: string;
  readonly canJumpToSection: (sectionId: string) => boolean;
  readonly onJumpToSection: (sectionId: string) => void;
}): ReactElement {
  return (
    <Row gap="field" align="center" data-slot="config-save-footer" role={role} {...(role === "status" ? { "aria-live": "polite" as const } : {})}>
      {children}
      {canJumpToSection(sectionId) ? (
        <Button type="button" variant="ghost" size="sm" onClick={(): void => onJumpToSection(sectionId)}>
          Show me
        </Button>
      ) : null}
    </Row>
  );
}

interface LocateArmProps {
  readonly sectionId: string;
  /** How many sections are in this state. */
  readonly sections: number;
  readonly canJumpToSection: (sectionId: string) => boolean;
  readonly onJumpToSection: (sectionId: string) => void;
}

/** A failed WRITE is urgent — assertive, so a screen reader interrupts (role="alert"). */
function ErroredArm({ sections, ...locate }: LocateArmProps): ReactElement {
  const count = sections === 1 ? "A section" : `${sections} sections`;
  return (
    <LocateRow role="alert" {...locate}>
      <Text voice="label">{`${count} failed to save${locate.canJumpToSection(locate.sectionId) ? ":" : "."}`}</Text>
    </LocateRow>
  );
}

/** A HELD write, not a failed one (side-eye PROSE-LIMIT P2). In a hosted pane the reporting section renders
 *  NO inline status, so this footer was the whole affordance — and it read "Saved · Synced across your
 *  devices." while a section's own field was refusing to save. Polite, not assertive: nothing broke, and
 *  the field carrying the REASON already announces itself. Locate, never retry (D41) — a retry on an
 *  invalid form is a no-op wearing a button.
 *
 *  "Not saved" is {@link AUTOSAVE_NOT_SAVED_TEXT}, the SAME words the section-level status renders, so a reader meeting this at the pane
 *  footer and then at the section's own header is told one thing once. The count is what the aggregate adds. */
function BlockedArm({ sections, ...locate }: LocateArmProps): ReactElement {
  const count = configSectionsNeedFixText(sections);
  return (
    <LocateRow role="status" {...locate}>
      <Text tone="destructive" voice="label">
        {AUTOSAVE_NOT_SAVED_TEXT}
      </Text>
      <Text voice="label">{`${count}${locate.canJumpToSection(locate.sectionId) ? "" : "."}`}</Text>
    </LocateRow>
  );
}

/** A VALID draft waiting on its section's own Save button. Nothing needs a fix, so the label is not
 *  destructive and the copy says whose move it is; the jump lands on the section holding the Save button. */
function UnsavedArm({ sections, ...locate }: LocateArmProps): ReactElement {
  const count = configSectionsWaitingText(sections);
  return (
    <LocateRow role="status" {...locate}>
      <Text voice="label">{AUTOSAVE_NOT_SAVED_TEXT}</Text>
      <Text voice="label">{`${count}${locate.canJumpToSection(locate.sectionId) ? "" : "."}`}</Text>
    </LocateRow>
  );
}

/** The aggregate readout for every section reporting into this host. */
export function ConfigSaveFooter(): ReactElement | null {
  const { canJumpToSection, onJumpToSection } = useSectionLocator();
  const aggregate = useAggregateSaveStatus();
  const erroredIds = useErroredSaveSections();
  const blockedIds = useBlockedSaveSections();
  const unsavedIds = useUnsavedSaveSections();
  const firstErrored = erroredIds[0];
  const firstBlocked = blockedIds[0];
  const firstUnsaved = unsavedIds[0];
  const locate = { canJumpToSection, onJumpToSection };

  if (aggregate === null) {
    return null;
  }
  if (aggregate === "unreadable") {
    // The stored settings blob cannot be read, so every section beneath this footer is refusing
    // identically and none of them is a place to jump TO — there is no locate arm, and the pane's own
    // `SettingsUnreadableGate` above the sections carries the REASON and the repair door. This line is the
    // aggregate STATE, and it exists because without it the footer read "Saved" over a pane where nothing
    // can be saved — the exact lie the `blocked` arm was minted to kill, one rung more absolute.
    // Polite: it is a standing property of the stored row, true before the reader touched anything.
    return (
      <Row aria-live="polite" align="center" data-slot="config-save-footer" gap="field" role="status">
        <Text tone="destructive" voice="label">
          {AUTOSAVE_NOT_SAVED_TEXT}
        </Text>
        <Text voice="label">Your settings couldn't be read.</Text>
      </Row>
    );
  }
  if (aggregate === "error" && firstErrored !== undefined) {
    return <ErroredArm sectionId={firstErrored} sections={erroredIds.length} {...locate} />;
  }
  if (aggregate === "blocked" && firstBlocked !== undefined) {
    return <BlockedArm sectionId={firstBlocked} sections={blockedIds.length} {...locate} />;
  }
  if (aggregate === "unsaved" && firstUnsaved !== undefined) {
    return <UnsavedArm sectionId={firstUnsaved} sections={unsavedIds.length} {...locate} />;
  }
  // "Saved" alone (#104 item 2, owner-ruled 2026-08-16). The trailing "· Synced across your devices." was
  // a SaaS promise this box does not make: orbweaver is a self-hosted single-user instance, and the
  // settings blob is saved to the box you are already looking at. Nothing was "synced", and no other
  // device exists to sync to. The word "Saved" is the whole true statement.
  const settled = aggregate === "saving" ? "Saving…" : AUTOSAVE_SAVED_TEXT;
  return (
    <Row gap="field" align="center" data-slot="config-save-footer" role="status" aria-live="polite">
      <Text voice="label">{settled}</Text>
    </Row>
  );
}
