// The CHARACTER TAKEOVER (tracked-field unification §3 — SETTLED, owner 2026-07-31): expanding a Status
// participant entry IS the sheet. Not an accordion — a FULL PANEL TAKEOVER with a breadcrumb back to the participants,
// holding everything Sheet-the-tab held (title · level · wallet · the d20 attribute values) PLUS this actor's
// live tracker readings, conditions and status line. Sheet-the-tab is GONE: a tab whose content migrated to
// another tab depending on the stat profile was a hallway, not a home, and nobody asks "Status or Sheet?"
// again — the answer is "the character".
//
// The takeover is a VIEW SWAP inside the tab viewport, which is what makes it work at every width: docked at
// 17rem or as the mobile full-width sheet, the panel's own scroll region simply shows the character instead
// of the participant list, and the breadcrumb (a real ≥44px-on-coarse button) is the only way back — it never opens a
// second navigation layer to fight the shell drawer, so the sanctioned modal fallback is not needed.
//
// EDIT authz mirrors the verbs: `patchSheet` (title/flavor/level/attributes) — host any actor, a member their OWN
// `user` ref, npcs carry no sheet; `editSnapshot` (wallet + every volatile plane) — `canEditShared`
// (host, D108: NOT gated by `trackersReadOnly` — that gates the MODEL write path only). Tracker DEFS are not
// authored here: they home ONCE in `config.trackers` on the Game tab (the whole point of the unification),
// so this surface reads defs and edits READINGS.

import { blobUrl } from "@orb/contracts/assets";
import type { RpgActorView, RpgStatProfile } from "@orb/contracts/rpg";
import { rpgActorVolatileLockBase } from "@orb/contracts/rpg";
import { Avatar } from "@orb/ui/avatar";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { ChevronLeft, Icon } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { savedStamp, timeLib } from "#lib";
import type { RpgPanelState } from "../hooks/use-rpg-context-state.ts";
import { useEditSnapshot, usePatchActor, usePatchSheet } from "../hooks/use-rpg-mutations.ts";
import { RPG_CHARACTER_BACK_NAME } from "../lib/rpg-names.ts";
import type { ActorEdit } from "./rpg-actor-trackers.tsx";
import { ActorMeters, ActorTrackerRows, ConditionChips, StatusLine } from "./rpg-actor-trackers.tsx";
import { AttributeGrid } from "./rpg-attribute-grid.tsx";
import { RpgAttributeSetup } from "./rpg-attribute-setup.tsx";
import { RpgFieldLock } from "./rpg-field-lock.tsx";
import { Kicker } from "./rpg-kicker.tsx";
import { RpgPopulateControl } from "./rpg-populate-control.tsx";
import { TrackerGrantsEditor } from "./rpg-tracker-grants.tsx";
import { TrackerValue } from "./tracker-blocks/index.ts";

/** The identity plane's write handlers. An absent handler means the viewer may not write that field, and the field
 *  renders read-only or not at all. */
interface IdentityEdits {
  readonly onEditTitle?: (next: string) => void;
  readonly onEditFlavor?: (next: string) => void;
  readonly onEditLevel?: (next: number | null) => void;
  readonly onEditCoin?: (name: string, next: number) => void;
  readonly onReleaseCoin?: (name: string) => void;
}

/** The hand-only progression LEVEL (§2.6) — `Level N`, editable-in-place for the sheet owner/host. A null level
 *  is omitted from a READ-ONLY view (nullable-honesty: no phantom "Level 0"); an editable view shows an empty
 *  field so the owner can SET it. A blank/non-numeric commit clears the level (null). */
function SheetLevel({ level, onEditLevel }: { readonly level: number | null; readonly onEditLevel?: IdentityEdits["onEditLevel"] }): ReactElement | null {
  if (level === null && onEditLevel === undefined) {
    return null;
  }
  if (onEditLevel === undefined) {
    return (
      <Badge size="sm" data-slot="sheet-level">
        <Text as="span" ink="muted" voice="datum">
          Level {level}
        </Text>
      </Badge>
    );
  }
  return (
    <Badge size="sm" data-slot="sheet-level">
      <Row gap="field" align="center">
        <Text as="span" voice="gloss">
          Level
        </Text>
        <TrackerValue
          ariaLabel="Level value"
          display={level === null ? "" : String(level)}
          kind="numeric"
          onEdit={(next): void => {
            const trimmed = next.trim();
            const n = Number.parseInt(trimmed, 10);
            onEditLevel(trimmed === "" || Number.isNaN(n) ? null : Math.max(0, n));
          }}
          textAlign="end"
          numeric={true}
          width="avatar-md"
        />
      </Row>
    </Badge>
  );
}

/** The sheet's FLAVOR prose (RV-11) — a quiet gloss line under the name: who this character is, in the
 *  host's own words. `patchSheet` has always written it and nothing ever read it back. Click-to-edit for
 *  whoever may write the sheet; read-only + empty ⇒ nothing at all (a per-character line nobody wrote is not
 *  a missing feature, so it gets no "none yet" placeholder). Wraps — it is free prose, not a reading. */
function SheetFlavor({ actor, onEditFlavor }: { readonly actor: RpgActorView; readonly onEditFlavor?: IdentityEdits["onEditFlavor"] }): ReactElement | null {
  if (onEditFlavor === undefined) {
    if (actor.sheet.flavor === "") {
      return null;
    }
    return (
      <Text as="span" voice="label" className="min-inline-0" inset="control" wrap="word">
        {actor.sheet.flavor}
      </Text>
    );
  }
  return (
    <Row touchFloor="block" minWidth="shrinks">
      <TrackerValue
        ariaLabel={`${actor.name} flavor`}
        display={actor.sheet.flavor}
        placeholder="a line about who they are…"
        ink="muted"
        onEdit={onEditFlavor}
        wrap={true}
        width="auto"
      />
    </Row>
  );
}

/** One wallet chip — `<amount> <name>` (#2 wallet editability). The AMOUNT is click-to-edit for the host
 *  (`editSnapshot` on the volatile wallet plane — a hand plane, host-only in v1); a pinned currency
 *  (`…wallet.<name>` locked, #10) carries the pin + Release inside the chip. Read-only renders the plain
 *  badge (the honest-arms arm). */
function WalletChip({
  coin,
  locked,
  onEditAmount,
  onRelease,
}: {
  readonly coin: { readonly name: string; readonly amount: number };
  readonly locked?: boolean;
  readonly onEditAmount?: (next: number) => void;
  readonly onRelease?: () => void;
}): ReactElement {
  return (
    <Badge size="sm" data-slot="sheet-wallet-chip">
      {onEditAmount === undefined ? (
        <Text as="span" ink="muted" voice="datum">
          {coin.amount} {coin.name}
        </Text>
      ) : (
        <Row gap="field" align="center">
          <TrackerValue
            ariaLabel={`${coin.name} amount`}
            display={String(coin.amount)}
            kind="numeric"
            onEdit={(next): void => {
              const n = Number.parseInt(next, 10);
              if (!Number.isNaN(n)) {
                onEditAmount(n);
              }
            }}
            textAlign="end"
            numeric={true}
            width="avatar-md"
            voice="label"
          />
          <Text as="span" voice="gloss">
            {coin.name}
          </Text>
          {locked === true && onRelease !== undefined ? <RpgFieldLock field={`the ${coin.name} purse`} onRelease={onRelease} /> : null}
        </Row>
      )}
    </Badge>
  );
}

/** The wallet row — every named amount this character carries, plus the honest none-yet line (an empty
 *  wallet has no add affordance anywhere: currencies arrive from the story, so silence would read as a
 *  missing feature rather than an empty purse). */
function WalletChips({
  wallet,
  lockBase,
  lockedPaths,
  onEditAmount,
  onRelease,
}: {
  readonly wallet: readonly { readonly name: string; readonly amount: number }[];
  readonly lockBase: string;
  readonly lockedPaths: readonly string[];
  readonly onEditAmount?: IdentityEdits["onEditCoin"];
  readonly onRelease?: IdentityEdits["onReleaseCoin"];
}): ReactElement {
  if (wallet.length === 0) {
    return <MutedLine>No coin yet: the story hands it out.</MutedLine>;
  }
  return (
    <>
      {wallet.map((coin) => (
        <WalletChip
          key={coin.name}
          coin={coin}
          locked={lockedPaths.includes(`${lockBase}.wallet.${coin.name}`)}
          {...(onEditAmount === undefined ? {} : { onEditAmount: (next: number): void => onEditAmount(coin.name, next) })}
          {...(onRelease === undefined ? {} : { onRelease: (): void => onRelease(coin.name) })}
        />
      ))}
    </>
  );
}

/** The IDENTITY block — portrait · name + title · the flavor gloss · the status line · level + wallet. The
 *  sheet planes (title/flavor/level) and the volatile planes (status/wallet) share one identity block;
 *  their WRITE doors differ (patchSheet vs editSnapshot), which is why each callback is separate and each is
 *  omitted when the viewer may not make that write (PERMISSION-omit, never a disabled twin). */
function IdentityBlock({
  actor,
  lockBase,
  lockedPaths,
  edit,
  onEditTitle,
  onEditFlavor,
  onEditLevel,
  onEditCoin,
  onReleaseCoin,
}: IdentityEdits & {
  readonly actor: RpgActorView;
  readonly lockBase: string;
  readonly lockedPaths: readonly string[];
  readonly edit?: ActorEdit;
}): ReactElement {
  return (
    <Row gap="block" align="start" data-slot="rpg-character-identity">
      <Avatar size="lg" alt={actor.name} hueSeed={actor.name} {...(actor.avatar === undefined ? {} : { src: blobUrl(actor.avatar) })}>
        {actor.name.slice(0, 1).toUpperCase()}
      </Avatar>
      <Stack gap="field" minWidth="shrinks" grow={true}>
        <Heading level={3} voice="label" className="min-inline-0" inset="control" wrap="word">
          {actor.name}
        </Heading>
        <SheetTitle actor={actor} {...(onEditTitle === undefined ? {} : { onEditTitle })} />
        {/* Flavor sits with the identity, ABOVE the volatile status line: who they are, then how they are. */}
        <SheetFlavor actor={actor} {...(onEditFlavor === undefined ? {} : { onEditFlavor })} />
        {actor.sheetSavedAt === null ? null : (
          // The inset the title, flavor and status lines wear (a read-only line, or the edit target's own padding), so the stamp starts where they do.
          <Text as="span" voice="gloss" className="min-inline-0" inset="control" wrap="word" data-slot="sheet-saved">
            {savedStamp(timeLib, actor.sheetSavedAt)}
          </Text>
        )}
        <StatusLine status={actor.volatile?.status ?? ""} {...(edit === undefined ? {} : { edit })} />
        <Row gap="field" align="center" wrap={true}>
          <SheetLevel level={actor.sheet.level} {...(onEditLevel === undefined ? {} : { onEditLevel })} />
          {/* The story's own purse, named apart from any Coin tracker the host adds below: that one is a game stat. */}
          <Row gap="field" align="center" wrap={true} role="group" aria-label="Story currency">
            <Text as="span" voice="gloss">
              Story currency
            </Text>
            <WalletChips
              wallet={actor.volatile?.wallet ?? []}
              lockBase={lockBase}
              lockedPaths={lockedPaths}
              {...(onEditCoin === undefined ? {} : { onEditAmount: onEditCoin })}
              {...(onReleaseCoin === undefined ? {} : { onRelease: onReleaseCoin })}
            />
          </Row>
        </Row>
      </Stack>
    </Row>
  );
}

/** This character's TRACKERS — meters then observations, or the honest doorway when it carries none (defs
 *  home on the Game tab; an actor with no carried tracker is a real, sayable state). */
function TrackerSection({
  actor,
  carriesNone,
  edit,
}: {
  readonly actor: RpgActorView;
  readonly carriesNone: boolean;
  readonly edit?: ActorEdit;
}): ReactElement {
  return (
    <Stack gap="field">
      <Kicker>Trackers</Kicker>
      {carriesNone ? (
        <MutedLine>{`${actor.name} carries no trackers yet: the host defines them in the Game tab, and every carrier gets the same one.`}</MutedLine>
      ) : (
        <Stack gap="field">
          <ActorMeters actor={actor} {...(edit === undefined ? {} : { edit })} />
          <ActorTrackerRows actor={actor} {...(edit === undefined ? {} : { edit })} />
        </Stack>
      )}
    </Stack>
  );
}

/** The CONDITIONS plane — lit chips (+ the host's add field). A read-only viewer with no conditions gets the
 *  honest none-yet line rather than an empty section (an invisible plane reads as an absent feature). */
function ConditionSection({ actor, edit }: { readonly actor: RpgActorView; readonly edit?: ActorEdit }): ReactElement {
  const conditions = actor.volatile?.conditions ?? [];
  return (
    <Stack gap="field">
      <Kicker>Conditions</Kicker>
      {conditions.length === 0 && edit === undefined ? (
        <MutedLine>{`Nothing on ${actor.name} right now.`}</MutedLine>
      ) : (
        <ConditionChips conditions={conditions} {...(edit === undefined ? {} : { onAdd: edit.onAddCondition, onRemove: edit.onRemoveCondition, edit })} />
      )}
    </Stack>
  );
}

export interface RpgCharacterDetailProps {
  readonly state: RpgPanelState;
  readonly actor: RpgActorView;
  /** The volatile-plane callbacks (host) — the SAME set the collapsed participant row uses. */
  readonly edit?: ActorEdit;
  /** Back to the characters (the breadcrumb) — the takeover's only exit. */
  readonly onBack: () => void;
}

/** The character takeover: breadcrumb · identity (portrait · name · title · level · wallet) · attributes ·
 *  this character's trackers · conditions. */
export function RpgCharacterDetail({ state, actor, edit, onBack }: RpgCharacterDetailProps): ReactElement {
  const { tracker, chatId, viewerUserId, isHost, canEditShared } = state;
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const patchSheet = usePatchSheet({ trpc, invalidation });
  const editSnapshot = useEditSnapshot({ trpc, invalidation });
  const patchActor = usePatchActor({ trpc, invalidation });

  // A member may edit only their OWN `user` sheet; a host may edit any. Cast actors have no sheet.
  // `trackersReadOnly` is NOT a factor (D108 — it gates the MODEL write path only).
  const ownRow = actor.actorRef.kind === "user" && actor.actorRef.userId === viewerUserId;
  const canEditSheet = (isHost || ownRow) && actor.actorRef.kind !== "npc";
  const profile: RpgStatProfile = state.game.publicConfig.statProfile;
  const carriesNone = actor.trackers.length === 0;
  // The VOLATILE base: the wallet is a volatile plane and the server pins it at
  // `…<actorKey>.volatile.wallet.<name>` (R2 moved the fields under that segment, and the merge walks the
  // stored JSON — a path without it pins and matches NOTHING). Read off the bare actor base, the purse chip's
  // pin could never fire and its Release would have cleared a key no snapshot holds.
  const lockBase = rpgActorVolatileLockBase(actor.actorRef);
  // The two write doors, resolved ONCE and PERMISSION-omitted where the viewer may not use them: the sheet
  // planes ride `patchSheet` (host any actor / a member their own), the wallet rides `editSnapshot`.
  const sheetWrites = canEditSheet
    ? {
        onEditTitle: (next: string): void => {
          patchSheet.mutate({ chatId, actorRef: actor.actorRef, patch: { className: next.trim() } });
        },
        onEditFlavor: (next: string): void => {
          patchSheet.mutate({ chatId, actorRef: actor.actorRef, patch: { flavor: next.trim() } });
        },
        onEditLevel: (next: number | null): void => {
          patchSheet.mutate({ chatId, actorRef: actor.actorRef, patch: { level: next } });
        },
      }
    : {};
  const walletWrites = canEditShared
    ? {
        // The purse slot rides `patchActor`'s named-amount op (an UPSERT server-side: setting a slot into
        // existence is the same gesture as editing one) — the fine `…wallet.<name>` pin is derived there.
        onEditCoin: (name: string, next: number): void =>
          patchActor.mutate({ chatId, targetRef: actor.actorRef, ops: [{ op: "setWalletAmount", name, amount: next }] }),
        onReleaseCoin: (name: string): void => editSnapshot.mutate({ chatId, patch: {}, releaseLocks: [`${lockBase}.wallet.${name}`] }),
      }
    : {};
  const attributeWrites = canEditSheet
    ? {
        onEditAttribute: (key: string, next: number | null): void => {
          patchSheet.mutate({ chatId, actorRef: actor.actorRef, patch: { attributes: { [key]: next } } });
        },
      }
    : {};

  return (
    <Stack gap="section" data-slot="rpg-character-detail">
      {/* The breadcrumb — a real button (keyboard-reachable, ≥44px on a coarse pointer through the shared
          control tokens), naming where it goes. The participant list is one step away from every character. */}
      <Row gap="field" align="center">
        <Button variant="ghost" size="sm" onClick={onBack} aria-label={RPG_CHARACTER_BACK_NAME}>
          <Icon icon={ChevronLeft} size="xs" />
          Characters
        </Button>
        <Text as="span" voice="gloss" aria-hidden={true}>
          /
        </Text>
        <Text as="span" voice="gloss" truncate={true}>
          {actor.name}
        </Text>
      </Row>

      <IdentityBlock
        actor={actor}
        lockBase={lockBase}
        lockedPaths={tracker.lockedPaths}
        {...(edit === undefined ? {} : { edit })}
        {...sheetWrites}
        {...walletWrites}
      />

      {canEditSheet && state.game.publicConfig.ruleset === "d20" ? (
        <RpgAttributeSetup
          chatId={chatId}
          profile={profile}
          onFill={(attributes): Promise<unknown> => patchSheet.mutateAsync({ chatId, actorRef: actor.actorRef, patch: { attributes } })}
        />
      ) : null}
      <AttributeGrid profile={profile} actor={actor} {...attributeWrites} />

      <TrackerSection actor={actor} carriesNone={carriesNone} {...(edit === undefined ? {} : { edit })} />
      <ConditionSection actor={actor} {...(edit === undefined ? {} : { edit })} />
      {/* The per-actor tracker-EXCEPTIONS editor — HOST-only (grants are the host's call; PERMISSION-omit, never
          a disabled twin) and NON-CAST (an `npc` actor has no sheet; its applicability rides the def's class /
          explicit list, not a per-actor grant). It edits `sheet.trackerGrants`/`trackerRevokes` through the
          same `patchSheet` door the identity planes use. */}
      {isHost && actor.actorRef.kind !== "npc" ? <TrackerGrantsEditor chatId={chatId} actor={actor} trackerDefs={tracker.trackerDefs} /> : null}
      {/* The born-state doorway — HOST-only (PERMISSION-omit: a member never sees a control that would refuse),
          and the one place the hand-only sheet fields can be model-written at all. */}
      {isHost ? <RpgPopulateControl chatId={chatId} actor={actor} canPopulate={state.game.canPopulate} /> : null}
    </Stack>
  );
}

/** The sheet TITLE beside the name ("Warden of House Vane") — the `className` field as a first-class datum,
 *  click-to-edit like everything else (patchSheet). Read-only + empty ⇒ nothing. */
function SheetTitle({ actor, onEditTitle }: { readonly actor: RpgActorView; readonly onEditTitle?: IdentityEdits["onEditTitle"] }): ReactElement | null {
  if (onEditTitle === undefined) {
    if (actor.sheet.className === "") {
      return null;
    }
    return (
      <Text as="span" voice="gloss" className="min-inline-0" inset="control" wrap="word">
        {actor.sheet.className}
      </Text>
    );
  }
  return (
    <Row gap="field" align="center" touchFloor="block" minWidth="shrinks">
      <TrackerValue ariaLabel={`${actor.name} title`} display={actor.sheet.className} placeholder="title…" onEdit={onEditTitle} wrap={true} width="auto" />
    </Row>
  );
}
