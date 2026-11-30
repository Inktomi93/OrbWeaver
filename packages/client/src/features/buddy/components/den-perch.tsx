// The buddy's corner of the Den, drawn as a cozy pixel game screen: the pet in its room with the husk of its cocoon, its
// toy, the food last served and a mood emote, a dialogue box with its portrait, name and line (its newest reaction,
// else its mood's line; never a reaction while the session's model is at work), its line history, its care (treat, play,
// mute), and a stat panel with its build state, bond, stats and the session's context. It shows with or without a
// session; the session parts wait for one. On a phone it is one strip, the name, bond and personality beside the narrow
// perch, and the stats move to the settings view. All of it is the companion as the server works it out
// (`buddy.companion`); the room reads no prose. Every picture is decoration beside text that says the same thing, except
// the pet itself, which is named.

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Avatar } from "@orb/ui/avatar";
import { Card } from "@orb/ui/card";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { usePrefersReducedMotion } from "@orb/ui/lib";
import { Meter } from "@orb/ui/meter";
import { Sprite } from "@orb/ui/sprite";
import { Heading, Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import { StatusChip } from "#components";
import type { Trpc } from "#data";
import { useSuspenseQuery, useTRPC } from "#data";
import { useMobileViewport } from "#state";
import { useDenPetMotion } from "../hooks/use-den-quirks.ts";
import { ownSheetAssetId, useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import { DEN_BOND_LABEL, DEN_CONTEXT_LABEL, DEN_DEFAULT_PET_NAME, DEN_STATS_NAME, denBondReadout, denContextReadout } from "../lib/buddy-copy.ts";
import { useHatchReveal } from "../lib/den-hatch-reveal.ts";
import type { BuildState } from "../lib/den-model.ts";
import {
  BUILD_STATE_VOCABULARY,
  DEN_BOND_TIER_LABELS,
  DEN_FOOD_ART,
  DEN_MOOD_EMOTE,
  DEN_MOOD_LINES,
  DEN_STAT_LABELS,
  DEN_STREAMING_STATES,
  denBondProgress,
  denMood,
  denStatScale,
} from "../lib/den-model.ts";
import type { DenPetLook } from "../lib/den-pet.ts";
import { denPetLook } from "../lib/den-pet.ts";
import { denRoomFor } from "../lib/den-rooms.ts";
import { DenCareActions } from "./den-care.tsx";
import { DenChangePet } from "./den-change-pet.tsx";
import { DenCocoon } from "./den-cocoon.tsx";
import { DenReactions } from "./den-reactions.tsx";
import { DenRoom } from "./den-room.tsx";
import { DenSleep } from "./den-sleep.tsx";

interface PetProps {
  readonly look: DenPetLook;
  readonly pose: BuddyPose;
  readonly label: string | null;
  readonly frame?: number;
}

function Pet({ look, pose, label, frame }: PetProps): ReactElement {
  // The kit's hurt rows open on a white or a red flash frame, by animal, so the pose holds its last frame: the recoil itself.
  const still = frame ?? (pose === "hurt" ? look.pack.rows.hurt.frames - 1 : undefined);
  const held = still === undefined ? {} : { frame: still };
  return look.kind === "pixel" ? (
    <Sprite pack={look.pack} pose={pose} label={label} size="pixel" zoom={look.zoom} {...held} />
  ) : (
    <Sprite pack={look.pack} pose={pose} label={label} size="lg" {...held} />
  );
}

// A cozy step meter: one frame of the strip per share of the whole, held still. Decoration beside the real meter.
function stepFrame(frames: number, value: number, max: number): number {
  return max <= 0 ? 0 : Math.round((Math.min(value, max) / max) * (frames - 1));
}

/** The session the perch reports on: its build state and its context use. */
interface DenPerchSession {
  readonly sessionId: BuddyBranchId;
  readonly state: BuildState;
}

export interface DenPerchProps {
  /** The session in view, or `null` when the familiar has none yet: the perch shows either way. */
  readonly session: DenPerchSession | null;
  /** What happened while the user was away, said once per visit; empty when nothing did. */
  readonly greeting: string;
}

type Companion = inferOutput<Trpc["buddy"]["companion"]>;

function useCompanion(): Companion {
  const trpc = useTRPC();
  return useSuspenseQuery(trpc.buddy.companion.queryOptions()).data;
}

// A familiar fresh out of its cocoon fades in once per hatch: the first perch to mount after it plays the fade and ends
// it for the hatch, so a remount (a new session, a Den remounted around a build) stands there at once. Reduced motion
// never arms the fade.
function useHatchArrival(): "from" | "settle" | undefined {
  const reduced = usePrefersReducedMotion();
  const reveal = useHatchReveal();
  const [arrives] = useState(reveal.arrival && !reduced);
  const [settled, setSettled] = useState(false);
  const arrived = useEffectEvent(reveal.arrived);
  useEffect(() => {
    if (!arrives) {
      arrived();
      return;
    }
    const frame = requestAnimationFrame(() => {
      setSettled(true);
      arrived();
    });
    return (): void => cancelAnimationFrame(frame);
  }, [arrives]);
  if (!arrives) {
    return undefined;
  }
  return settled ? "settle" : "from";
}

/** The familiar's stats as pixel meters, each on the scale its strongest stat sets. */
function DenStats({ companion }: { readonly companion: Companion }): ReactElement {
  const statScale = denStatScale(companion.stats);
  return (
    <Stack gap="tight">
      <Heading level={3} voice="kicker">
        {DEN_STATS_NAME}
      </Heading>
      <Grid cols="cell" gap="row">
        {BUDDY_STATS.map((stat) => (
          <Meter key={stat} kind="linear" skin="pixel" label={DEN_STAT_LABELS[stat]} showValue={true} value={companion.stats[stat]} max={statScale} />
        ))}
      </Grid>
    </Stack>
  );
}

/** The familiar's stats on their own, for the settings view on a phone, where the perch has no room for them. */
export function DenStatsSection(): ReactElement {
  return <DenStats companion={useCompanion()} />;
}

// The session's context use beside the tea mug that fills with it.
function SessionContext({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({ sessionId }));
  const teaFrames = COZY_PIXEL_ART.meterTeaMug.rows.play.frames;
  return (
    <Row gap="row" align="end">
      <Sprite pack={COZY_PIXEL_ART.meterTeaMug} pose="play" label={null} size="pixel" frame={stepFrame(teaFrames, context.fill ?? 0, context.size)} />
      <Meter
        kind="linear"
        skin="pixel"
        label={DEN_CONTEXT_LABEL}
        max={context.size}
        showValue={true}
        value={context.fill ?? 0}
        formatValue={(): string => denContextReadout(context.fill, context.size)}
        getAriaValueText={(): string => denContextReadout(context.fill, context.size)}
      />
    </Row>
  );
}

export function DenPerch({ session, greeting }: DenPerchProps): ReactElement {
  const trpc = useTRPC();
  const phone = useMobileViewport();
  const companion = useCompanion();
  const motion = useDenPetMotion(companion, session?.state ?? "idle");
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const arrival = useHatchArrival();
  const mood = denMood(companion);
  const look = denPetLook(companion.pet, useOwnSheetPack(ownSheetAssetId(companion.pet)));
  const name = companion.name ?? DEN_DEFAULT_PET_NAME;
  const bond = denBondProgress(companion.bond);
  const bondReadout = denBondReadout(DEN_BOND_TIER_LABELS[companion.bond.tier], companion.bond.xp, companion.bond.nextTierXp);
  // The welcome back speaks first, then the familiar's newest reaction while it is awake and its session's model is not at
  // work, then its mood's own line.
  const streaming = session !== null && DEN_STREAMING_STATES.has(session.state);
  const reaction = companion.asleep || streaming ? null : companion.reaction;
  const line = greeting === "" ? (reaction?.line ?? DEN_MOOD_LINES[mood]) : greeting;
  const room = (
    <DenRoom
      room={denRoomFor(settings.config.buddy.denRoom, companion.stats)}
      asleep={companion.asleep}
      view={phone ? "perch" : "room"}
      familiarLeft={motion.left}
      fixed={{
        cocoon: <DenCocoon stage="husk" />,
        toy: <Sprite pack={COZY_PIXEL_ART.yarn} pose="play" label={null} size="pixel" />,
        ...(motion.care.food === null ? {} : { food: <Sprite pack={COZY_PIXEL_ART[DEN_FOOD_ART[motion.care.food]]} pose="play" label={null} size="pixel" /> }),
        familiar: (
          <Stack gap="tight" align="center" {...(arrival === undefined ? {} : { arrival })}>
            <Sprite pack={COZY_PIXEL_ART[DEN_MOOD_EMOTE[mood]]} pose="play" label={null} size="pixel" />
            <Pet look={look} pose={motion.pose} label={name} />
          </Stack>
        ),
      }}
    />
  );
  const bondMeter = (
    <Meter
      kind="linear"
      skin="pixel"
      label={DEN_BOND_LABEL}
      showValue={true}
      value={bond.value}
      max={bond.max}
      formatValue={(): string => bondReadout}
      getAriaValueText={(): string => bondReadout}
    />
  );
  const care = (
    <Row gap="row" align="center" justify="between" wrap={true}>
      {session === null ? null : <StatusChip vocabulary={BUILD_STATE_VOCABULARY} status={session.state} />}
      <Row gap="row" align="center" wrap={true}>
        <DenCareActions pet={companion.pet} care={motion.care} />
      </Row>
    </Row>
  );

  if (phone) {
    // One strip on a phone: who the familiar is beside the narrow perch, then its care and the session's context. No
    // frame holds another; the scene's own is the only one.
    return (
      <Stack gap="block" data-slot="den-perch">
        <Row gap="row" align="start">
          <Stack gap="tight" minWidth="shrinks" grow={true}>
            <Heading level={2} face="display">
              {name}
            </Heading>
            {bondMeter}
            <Text voice="gloss" ink="muted" clamp={2} data-slot="den-personality">
              {companion.personality}
            </Text>
          </Stack>
          {/* The scene sizes its pixels to its own width, so its column takes a definite share of the strip. */}
          <Stack grow={true} minWidth="shrinks">
            {room}
          </Stack>
        </Row>
        <Text>{line}</Text>
        {care}
        {session === null ? null : <SessionContext sessionId={session.sessionId} />}
      </Stack>
    );
  }
  return (
    <Stack gap="block" data-slot="den-perch">
      {room}

      <Card frame="bubble">
        <Row gap="row" align="center">
          <Avatar frame="pixel-round" alt="">
            <Pet look={look} pose="idle" label={null} frame={0} />
          </Avatar>
          <Stack gap="tight">
            <Heading level={2} face="display">
              {name}
            </Heading>
            <Text voice="gloss" ink="muted" data-slot="den-personality">
              {companion.personality}
            </Text>
            <Text>{line}</Text>
          </Stack>
        </Row>
      </Card>

      <Card frame="panel">
        <Stack gap="block">
          {care}
          {bondMeter}
          <DenStats companion={companion} />
          {session === null ? null : <SessionContext sessionId={session.sessionId} />}
        </Stack>
      </Card>

      <DenReactions />
      <DenChangePet pet={companion.pet} />
      <DenSleep />
    </Stack>
  );
}
