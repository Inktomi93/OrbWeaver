// The Scene tab's CAST section — the on-stage cards AND the "Known characters" disclosure. Apart from
// `rpg-scene-tab.tsx`; the two lists are ONE anatomy, so they live together.
//
// THE OFFSTAGE NPC IS A PERSON THE HOST CAN SEE. Departure is a PRESENCE drop, and everything is retained —
// identity row (name, emoji, mood, relationship, the standing guides) and tracked state — so the disclosure
// below is where the retained person lives: readable, editable through the SAME card the stage uses, and
// DISMISSABLE (`rpg.dismissActor`, the gesture the actor plane's additive merge policy always named and
// never had).
//
// Every edit here is an OP on the actor's own row — identity and volatile alike — never a whole-plane image
// rebuilt from the live npcs, which would pin the ENTIRE plane on one NPC's mood edit.

import type { RpgActorRef, RpgActorView, RpgNpcGuideField, RpgNpcRef, RpgRelationship, RpgTrackerDef, RpgTrackerEntry } from "@orb/contracts/rpg";
import { RPG_NPC_GUIDE_FIELDS, trackerCeiling, trackerReading } from "@orb/contracts/rpg";
import { readOwnKey } from "@orb/kit/objects";
import { Button } from "@orb/ui/button";
import { ChevronDown, ChevronRight, Icon, UserPlus, X } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { MutedLine, Tip } from "#components";
import { DIALOG_VERBS } from "#lib";
import { actorKey } from "../lib/actor-key.ts";
import { RELATIONSHIP_GLYPHS, resolveTrackerIcon } from "../lib/glyphs.ts";
import { meterDisplayNumber } from "../lib/profile.ts";
import {
  npcCancelPromoteName,
  npcConfirmDismissName,
  npcConfirmPromoteName,
  npcDismissName,
  npcDismissQuestionLabel,
  npcPromoteName,
  npcPromoteQuestionLabel,
  npcPromoteTipLabel,
  RPG_HIDE_KNOWN_CHARACTERS_NAME,
  RPG_SHOW_KNOWN_CHARACTERS_NAME,
} from "../lib/rpg-names.ts";
import { resolveTrackerColor, trackColorProps } from "../lib/track-color.ts";
import { Kicker } from "./rpg-kicker.tsx";
import { MeterRow, NpcCard } from "./tracker-blocks/index.ts";

/** The standing guides this actor actually carries — spread onto the card so an UNWRITTEN guide is
 *  simply absent (no line, never a "none" placeholder). The story authors them; the host may correct what is
 *  there, and there is nothing honest to show for one nobody has written. */
function guideProps(identity: NonNullable<RpgActorView["identity"]>): Partial<Record<RpgNpcGuideField, string>> {
  const out: Partial<Record<RpgNpcGuideField, string>> = {};
  for (const field of RPG_NPC_GUIDE_FIELDS) {
    const text = identity[field]?.trim() ?? "";
    if (text !== "") {
      out[field] = text;
    }
  }
  return out;
}

/** The host's writers for ONE npc's row (R2) — every one an OP against the actor's own ref, identity
 *  and volatile alike. The retired shape rebuilt the whole `presentCharacters` array on every keystroke. */
export interface SceneNpcEdit {
  /** Write one identity TEXT field (`mood`, a standing guide, the display `name` — the rename R2's slug key
   *  exists to make safe). The server pins the FINE `…identity.<field>` path, so pinning one NPC's mood no
   *  longer freezes every npc the way the plane-level `presentCharacters` lock did. */
  readonly onEditIdentityText: (targetRef: RpgActorRef, field: "name" | "mood" | RpgNpcGuideField, text: string) => void;
  readonly onEditRelationship: (targetRef: RpgActorRef, relationship: RpgRelationship) => void;
  /** Write ONE tracked value on an npc. The CURRENT reading is not passed: `patchActor`'s `setTracker`
   *  merges onto whatever the true head carries, so the panel never hands back a value it read a beat ago. */
  readonly onEditTracker: (targetRef: RpgActorRef, def: RpgTrackerDef, next: string | number) => void;
  /** Drop this actor from the game entirely — state, presence and locks (`rpg.dismissActor`). */
  readonly onDismiss: (targetRef: RpgActorRef) => void;
  /** PROMOTE this known character to a character (`rpg.promoteActor`, R4) — mint her a character card + a seat
   *  in the room and re-key her tracked row onto that identity. Takes the CAST arm only: promoting a participant
   *  actor is meaningless, and the wire cannot express it either. */
  readonly onPromote: (targetRef: RpgNpcRef) => void;
}

/** ONE npc's card — identity, its carried trackers, its readings. Shared by the on-stage list and the
 *  Known-characters disclosure, because they are two views of ONE row (R2), never two shapes. */
function SceneNpcCard({ actor, edit }: { readonly actor: RpgActorView; readonly edit?: SceneNpcEdit }): ReactElement | null {
  const identity = actor.identity;
  if (identity === null) {
    return null;
  }
  // The trackers THIS actor carries, resolved server-side through the ONE carrier predicate — so the card
  // shows exactly the set the model's write schema offered for them (never a re-derivation).
  const values = actor.volatile?.trackerValues ?? {};
  const entries: RpgTrackerEntry[] = actor.trackers.map((def) => ({ def, value: readOwnKey(values, def.key) ?? null }));
  const meters = entries.filter((e) => e.def.shape === "meter");
  const texts = entries
    .filter((e) => e.def.shape !== "meter")
    .map((e) => ({ name: e.def.label, value: trackerReading(e.def, e.value ?? undefined)?.replace(`${e.def.label}: `, "") ?? "" }));
  const ref = actor.actorRef;
  const editProps =
    edit === undefined
      ? {}
      : {
          onEditMood: (next: string): void => edit.onEditIdentityText(ref, "mood", next),
          onEditGuide: (field: RpgNpcGuideField, next: string): void => edit.onEditIdentityText(ref, field, next),
          onEditRelationshipKind: (next: RpgRelationship["kind"]): void =>
            edit.onEditRelationship(ref, { kind: next, label: next === "custom" ? identity.relationship.label : "" }),
          onEditField: (label: string, next: string): void => {
            const entry = entries.find((e) => e.def.label === label);
            if (entry !== undefined) {
              edit.onEditTracker(ref, entry.def, next);
            }
          },
        };
  return (
    <NpcCard
      name={actor.name}
      {...(identity.emoji === "" ? {} : { emoji: identity.emoji })}
      {...(identity.mood === "" ? {} : { mood: identity.mood })}
      {...guideProps(identity)}
      relationship={identity.relationship}
      fields={texts}
      // The relationship KIND glyph (the closed-vocab Record) leads the edit-mode picker.
      relationshipGlyph={<Icon icon={RELATIONSHIP_GLYPHS[identity.relationship.kind]} size="xs" ink="muted" className="shrink-0" />}
      {...editProps}
      {...(meters.length === 0
        ? {}
        : {
            meters: meters.map((m, i) => (
              <MeterRow
                key={m.def.key}
                label={m.def.label}
                // WHOSE meter — two npc cards on one tab otherwise offer two "Vitality value" buttons.
                subject={actor.name}
                // NULL stays null (side-eye 08-01): `?? 0` published "0/0" as this NPC's reading.
                value={meterDisplayNumber(m.def, m.value ?? undefined)}
                // The EFFECTIVE ceiling (this carrier's override, else the def default) — one resolver.
                max={trackerCeiling(m.def, m.value ?? undefined)}
                // The def's own color, else the ordinal ramp — the SAME derivation the host-console
                // definition row and the band orb use (definition and display one system).
                {...trackColorProps(resolveTrackerColor(m.def.color, i))}
                glyph={resolveTrackerIcon(m.def.icon)}
                {...(edit === undefined ? {} : { onEditValue: (next: number): void => edit.onEditTracker(ref, m.def, Math.max(0, next)) })}
              />
            )),
          })}
    />
  );
}

export function SceneNpcs({
  npcs,
  edit,
  lockPin,
}: {
  readonly npcs: readonly RpgActorView[];
  readonly edit?: SceneNpcEdit;
  /** The section-scoped presence hand-lock pin — `null` when unlocked/not-host. */
  readonly lockPin?: ReactNode;
}): ReactElement {
  if (npcs.length === 0) {
    // The honest empty-npc doorway: the scene fills from the story; nothing to author by hand here.
    return <MutedLine>No NPCs on stage yet. The story brings them in.</MutedLine>;
  }

  return (
    <Stack gap="field">
      <Kicker trailing={lockPin}>On stage: {npcs.length}</Kicker>
      {npcs.map((actor) => (
        <SceneNpcCard key={actorKey(actor)} actor={actor} {...(edit === undefined ? {} : { edit })} />
      ))}
    </Stack>
  );
}

/** THE KNOWN-CHARACTERS DISCLOSURE — every npc the game has met who is NOT on stage.
 *
 *  Departure is a presence drop and nothing else, so retained state is never invisible: this is where the
 *  retained person lives — readable,
 *  editable through the same card the stage uses, DISMISSABLE (`rpg.dismissActor`, the gesture the plane's
 *  additive merge policy names) and PROMOTABLE (`rpg.promoteActor`): the recurring
 *  stranger earns a real character card and a seat in the room. The two durable doorways home here together,
 *  and only here: the on-stage cards are the NOW window, and neither of these is a move in the scene.
 *
 *  Collapsed by default: it is a memory, not the scene. The count rides the summary so a host knows there is
 *  something behind it without opening it. */
export function SceneKnownCharacters({ offstage, edit }: { readonly offstage: readonly RpgActorView[]; readonly edit?: SceneNpcEdit }): ReactElement | null {
  const [open, setOpen] = useState(false);
  if (offstage.length === 0) {
    return null;
  }
  return (
    <Stack gap="field" data-slot="rpg-known-characters">
      <Row gap="field" align="center" justify="between">
        <Kicker>Known characters: {offstage.length}</Kicker>
        <Tip text={open ? "Hide the characters who are not in this scene" : "Characters the story has met who are not in this scene"}>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-label={open ? RPG_HIDE_KNOWN_CHARACTERS_NAME : RPG_SHOW_KNOWN_CHARACTERS_NAME}
            onClick={(): void => setOpen(!open)}
          >
            <Icon icon={open ? ChevronDown : ChevronRight} size="xs" />
            {open ? "Hide" : "Show"}
          </Button>
        </Tip>
      </Row>
      {open ? (
        <Stack gap="field">
          {offstage.map((actor) => (
            <Stack key={actorKey(actor)} gap="field">
              <SceneNpcCard actor={actor} {...(edit === undefined ? {} : { edit })} />
              {edit === undefined ? null : <KnownCharacterDoorways actor={actor} edit={edit} />}
            </Stack>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

/** The two DURABLE doorways a known character has, and the only two gestures in this panel that reach outside
 *  the swipe-volatile plane: DISMISS forgets her (the row, her presence, her pins), PROMOTE keeps her forever
 *  (a character card in the host's library + a seat in this room). They live together because they are the same
 *  decision asked twice — "is this person finished, or is she part of the story now?" — and they are the reason
 *  this section is a disclosure rather than a list: an accidental click here is not undoable by a re-edit.
 *
 *  BOTH ASK FIRST, and only ONE can be asking (`pending` is a single state, not two booleans): a row offering
 *  two open confirmations is a row where the wrong button is one mis-aim away. Every control is NAMED BY WHOSE
 *  IT IS (the side-eye 08-01 rule) — a disclosure of N characters would otherwise offer N buttons all called
 *  "Dismiss", with the name in the DOM and not in the control's accessible name. */
function KnownCharacterDoorways({ actor, edit }: { readonly actor: RpgActorView; readonly edit: SceneNpcEdit }): ReactElement {
  const [pending, setPending] = useState<"dismiss" | "promote" | null>(null);
  const promoteRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<NonNullable<typeof pending> | null>(null);
  const ref = actor.actorRef;

  useLayoutEffect(() => {
    if (pending === null && returnFocus.current !== null) {
      const target = returnFocus.current === "promote" ? promoteRef : dismissRef;
      returnFocus.current = null;
      target.current?.focus();
    }
  }, [pending]);

  const cancel = (action: NonNullable<typeof pending>): void => {
    returnFocus.current = action;
    setPending(null);
  };

  if (pending === "dismiss") {
    return (
      <Row gap="field" align="center" justify="end" wrap={true}>
        <Text as="span" voice="gloss" className="min-inline-0" cap="fit" wrap="anywhere">
          {npcDismissQuestionLabel(actor.name)}
        </Text>
        <Button variant="ghost" size="sm" aria-label={`Keep ${actor.name}`} onClick={(): void => cancel("dismiss")}>
          {DIALOG_VERBS.keep}
        </Button>
        <Button tone="destructive" size="sm" aria-label={npcConfirmDismissName(actor.name)} onClick={(): void => edit.onDismiss(ref)}>
          Dismiss
        </Button>
      </Row>
    );
  }
  if (pending === "promote" && ref.kind === "npc") {
    return (
      <Row gap="field" align="center" justify="end" wrap={true}>
        {/* THE CONFIRM IS WHERE THE PANEL SAYS WHAT DOES NOT CARRY. Her tracked state, her scene presence and
            the host's pins all follow her across the re-key; her mood and her stance toward the player have no
            home on a participant (a stance is an npc's datum), so they end here. A host who discovers
            that afterwards discovers it as a bug. */}
        <Text as="span" voice="gloss" className="min-inline-0" cap="fit" wrap="anywhere">
          {npcPromoteQuestionLabel(actor.name)}
        </Text>
        <Button variant="ghost" size="sm" aria-label={npcCancelPromoteName(actor.name)} onClick={(): void => cancel("promote")}>
          {DIALOG_VERBS.cancel}
        </Button>
        <Button size="sm" aria-label={npcConfirmPromoteName(actor.name)} onClick={(): void => edit.onPromote(ref)}>
          Promote
        </Button>
      </Row>
    );
  }
  return (
    <Row gap="field" align="center" justify="end" wrap={true}>
      {/* PERMISSION-shaped ABSENCE, not a disabled control: a participant actor has nothing to promote (she already
          has a card), so the doorway simply is not there for one. */}
      {ref.kind === "npc" ? (
        <Tip text={npcPromoteTipLabel(actor.name)}>
          <Button ref={promoteRef} variant="ghost" size="sm" aria-label={npcPromoteName(actor.name)} onClick={(): void => setPending("promote")}>
            <Icon icon={UserPlus} size="xs" />
            Promote
          </Button>
        </Tip>
      ) : null}
      <Tip text={`Forget ${actor.name}: removes their state from this game`}>
        <Button ref={dismissRef} variant="ghost" size="sm" aria-label={npcDismissName(actor.name)} onClick={(): void => setPending("dismiss")}>
          <Icon icon={X} size="xs" />
          Dismiss
        </Button>
      </Tip>
    </Row>
  );
}
