// The familiar in the Den's context pane. The band is its corner, drawn as a cozy pixel scene: the pet in its room with the
// husk of its cocoon, its toy, the food last served and a mood emote on its head; then its name, personality and line (the
// welcome back, else its newest reaction, never one while the session's model is at work, else its mood's line), its
// bond, and its care (treat, play, mute), which the pet acts out in the scene above. Only the scene is pixel art; every
// control wears the app's own skin. The Stats tab holds the session's build state and context, and the familiar's stats.
// All of it is the companion as the server works it out (`buddy.companion`); the room reads no prose. Every picture is
// decoration beside text that says the same thing, except the pet itself, which is named.

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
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
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { hatchArrived, useHatchArrivalPending } from "#state";
import { useGreetBuddy } from "../hooks/use-buddy-mutations.ts";
import { useDenPetMotion } from "../hooks/use-den-quirks.ts";
import { useDenSessionBuild } from "../hooks/use-den-session.ts";
import { ownSheetAssetId, useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import {
  DEN_BOND_LABEL,
  DEN_CONTEXT_LABEL,
  DEN_DEFAULT_PET_NAME,
  DEN_STATS_NAME,
  denBondReadout,
  denContextReadout,
  denGreetingLine,
} from "../lib/buddy-copy.ts";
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
import { denEmoteDrop, denPetLook } from "../lib/den-pet.ts";
import { denRoomFor } from "../lib/den-rooms.ts";
import { DenCareActions } from "./den-care.tsx";
import { DenChangePet } from "./den-change-pet.tsx";
import { DenCocoon } from "./den-cocoon.tsx";
import { DenReactions } from "./den-reactions.tsx";
import { DenRoom } from "./den-room.tsx";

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
  const [arrives] = useState(useHatchArrivalPending() && !reduced);
  const [settled, setSettled] = useState(false);
  const arrived = useEffectEvent(hatchArrived);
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
          <Meter key={stat} kind="linear" label={DEN_STAT_LABELS[stat]} showValue={true} value={companion.stats[stat]} max={statScale} />
        ))}
      </Grid>
    </Stack>
  );
}

// The session's context use.
function SessionContext({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({ sessionId }));
  return (
    <Meter
      kind="linear"
      label={DEN_CONTEXT_LABEL}
      max={context.size}
      showValue={true}
      value={context.fill ?? 0}
      formatValue={(): string => denContextReadout(context.fill, context.size)}
      getAriaValueText={(): string => denContextReadout(context.fill, context.size)}
    />
  );
}

function SessionStanding({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const { state } = useDenSessionBuild(sessionId);
  return (
    <Stack gap="block">
      <Row>
        <StatusChip vocabulary={BUILD_STATE_VOCABULARY} status={state} />
      </Row>
      <SessionContext sessionId={sessionId} />
    </Stack>
  );
}

/** The Stats tab: the session's build state and context, and the familiar's stats. */
export function DenStatsTab({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  const companion = useCompanion();
  return (
    <Stack gap="section" data-slot="den-stats">
      {sessionId === null ? null : <SessionStanding sessionId={sessionId} />}
      <DenStats companion={companion} />
    </Stack>
  );
}

// What happened while the user was away, read once per visit. The greeting stamps the visit, so a second call in the same
// visit finds nothing; the first answer is the one the familiar says.
function useVisitGreeting(): string {
  const trpc = useTRPC();
  const greet = useGreetBuddy({ trpc, invalidation: useInvalidation() });
  const [line, setLine] = useState<string | null>(null);
  const fire = greet.mutate;
  useEffect(() => {
    fire(undefined, {
      onSuccess: (greeting): void => setLine((first) => first ?? denGreetingLine(greeting.endedSince.length, greeting.proposalsWaiting, greeting.story)),
    });
  }, [fire]);
  return line ?? "";
}

interface DenBandProps {
  /** Where the session's newest build stands, or `idle` with no session. */
  readonly state: BuildState;
}

function DenBandScene({ state }: DenBandProps): ReactElement {
  const trpc = useTRPC();
  const companion = useCompanion();
  const greeting = useVisitGreeting();
  const motion = useDenPetMotion(companion, state);
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const arrival = useHatchArrival();
  const mood = denMood(companion);
  const look = denPetLook(companion.pet, useOwnSheetPack(ownSheetAssetId(companion.pet)));
  const name = companion.name ?? DEN_DEFAULT_PET_NAME;
  const bond = denBondProgress(companion.bond);
  const bondReadout = denBondReadout(DEN_BOND_TIER_LABELS[companion.bond.tier], companion.bond.xp, companion.bond.nextTierXp);
  const reaction = companion.asleep || DEN_STREAMING_STATES.has(state) ? null : companion.reaction;
  const line = greeting === "" ? (reaction?.line ?? DEN_MOOD_LINES[mood]) : greeting;
  return (
    <Stack gap="block" data-slot="den-band">
      <DenRoom
        room={denRoomFor(settings.config.buddy.denRoom, companion.stats)}
        asleep={companion.asleep}
        view="room"
        familiarLeft={motion.left}
        fixed={{
          cocoon: <DenCocoon stage="husk" />,
          toy: <Sprite pack={COZY_PIXEL_ART.yarn} pose="play" label={null} size="pixel" />,
          ...(motion.care.food === null
            ? {}
            : { food: <Sprite pack={COZY_PIXEL_ART[DEN_FOOD_ART[motion.care.food]]} pose="play" label={null} size="pixel" /> }),
          familiar: (
            <Stack gap="tight" align="center" {...(arrival === undefined ? {} : { arrival })}>
              {/* The emote drops over the frame's empty rows, so it stands on the head of a low animal as of a tall one. */}
              <Stack style={{ marginBlockEnd: `calc(${String(-denEmoteDrop(look))} * var(--pixel-unit, var(--size-pixel-unit)))` }}>
                <Sprite pack={COZY_PIXEL_ART[DEN_MOOD_EMOTE[mood]]} pose="play" label={null} size="pixel" />
              </Stack>
              <Pet look={look} pose={motion.pose} label={name} />
            </Stack>
          ),
        }}
      />
      <Stack gap="tight">
        <Heading level={2}>{name}</Heading>
        <Text voice="gloss" ink="muted" clamp={2} data-slot="den-personality">
          {companion.personality}
        </Text>
        <Text data-slot="den-line">{line}</Text>
      </Stack>
      <Meter
        kind="linear"
        label={DEN_BOND_LABEL}
        showValue={true}
        value={bond.value}
        max={bond.max}
        formatValue={(): string => bondReadout}
        getAriaValueText={(): string => bondReadout}
      />
      <Row gap="row" align="center" wrap={true}>
        <DenCareActions pet={companion.pet} care={motion.care} />
      </Row>
    </Stack>
  );
}

function SessionBand({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  return <DenBandScene state={useDenSessionBuild(sessionId).state} />;
}

/** The familiar's band: its scene, who it is, what it says, its bond and its care. */
export function DenBand({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return sessionId === null ? <DenBandScene state="idle" /> : <SessionBand sessionId={sessionId} />;
}

/** The Care tab: the pet it wears and the lines it said. */
export function DenCareTab(): ReactElement {
  const companion = useCompanion();
  return (
    <Stack gap="section" data-slot="den-care-tab">
      <Row>
        <DenChangePet pet={companion.pet} />
      </Row>
      <DenReactions />
    </Stack>
  );
}
