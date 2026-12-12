// The familiar in the Den's context pane. The band is its corner, drawn as a cozy pixel scene: the pet in its room with the
// husk of its cocoon, its toy, the food last served and a mood emote on its head; then its name, personality, line (its
// newest reaction, never one while the session's model is at work, else its mood's line) and bond. The Familiar tab holds
// its care (treat, play, mute), which the pet acts out in the band's scene, the pet it wears, the away story, its stats
// and its lines. The scene, the stat and bond meters and the working loader are pixel game pieces; every control wears the app's own skin.
// All of it is the companion as the server works it out (`buddy.companion`); the room reads no prose. Every picture is
// decoration beside text that says the same thing, except the pet itself, which is named.

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import type { StackProps } from "@orb/ui/layout";
import { Grid, Row, Section, Stack } from "@orb/ui/layout";
import { usePrefersReducedMotion } from "@orb/ui/lib";
import { Meter } from "@orb/ui/meter";
import { Sprite } from "@orb/ui/sprite";
import { Heading, Text } from "@orb/ui/text";
import { useQueryClient } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import type { Trpc } from "#data";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { hatchArrived, setDenGreeting, useDenGreeting, useHatchArrivalPending } from "#state";
import { useGreetBuddy } from "../hooks/use-buddy-mutations.ts";
import { useDenPetMotion } from "../hooks/use-den-quirks.ts";
import { useDenSessionBuild } from "../hooks/use-den-session.ts";
import { ownSheetAssetId, useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import {
  DEN_AWAY_HEADING,
  DEN_BOND_LABEL,
  DEN_BOND_START_HINT,
  DEN_CONTEXT_LABEL,
  DEN_DEFAULT_PET_NAME,
  DEN_STAT_GROWTH,
  DEN_STATS_NAME,
  denBondReadout,
  denContextReadout,
  denGreetingLine,
} from "../lib/buddy-copy.ts";
import type { BuildState } from "../lib/den-model.ts";
import {
  DEN_BOND_TIER_LABELS,
  DEN_FOOD_ART,
  DEN_MOOD_EMOTE,
  DEN_MOOD_LINES,
  DEN_STAT_LABELS,
  DEN_STREAMING_STATES,
  denAwayNews,
  denBondProgress,
  denMood,
  denStatScale,
} from "../lib/den-model.ts";
import type { DenPetLook } from "../lib/den-pet.ts";
import { denEmoteDrop, denPetLook } from "../lib/den-pet.ts";
import { denRoomFor } from "../lib/den-rooms.ts";
import { DenCareActions } from "./den-care.tsx";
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
function useHatchArrival(): StackProps["arrival"] {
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

/** The familiar's stats as pixel meters, game pieces like the scene, each on the scale its strongest stat sets. */
function DenStats({ companion }: { readonly companion: Companion }): ReactElement {
  const statScale = denStatScale(companion.stats);
  return (
    <Stack gap="tight">
      <Heading level={3} voice="kicker">
        {DEN_STATS_NAME}
      </Heading>
      <Grid cols="cell" gap="row">
        {BUDDY_STATS.map((stat) => (
          <Stack key={stat} gap="tight">
            <Meter kind="linear" label={DEN_STAT_LABELS[stat]} showValue={true} value={companion.stats[stat]} max={statScale} />
            <Text voice="gloss">{DEN_STAT_GROWTH[stat]}</Text>
          </Stack>
        ))}
      </Grid>
    </Stack>
  );
}

/** The session's context use, for the session's Changes. */
export function DenSessionContext({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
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

// What happened while the user was away, read once per visit. The greeting is a pure read — it never stamps the visit —
// so the first answer is the one the familiar says, held by the store while the pane stays up.
// The band asks, since it shows whenever the familiar's pane does; the Familiar tab tells it.
function useVisitGreeting(): void {
  const trpc = useTRPC();
  const greet = useGreetBuddy({ trpc, invalidation: useInvalidation() });
  const queryClient = useQueryClient();
  const fire = greet.mutate;
  useEffect(() => {
    fire(undefined, {
      onSuccess: (greeting): void => {
        // The band's own read has filled the list by now; the sessions waiting on an answer are the ones it marks.
        const sessions = queryClient.getQueryData(trpc.buddy.listSessions.queryKey()) ?? [];
        const askingIds = new Set(sessions.flatMap((session) => (session.asking ? [session.id] : [])));
        setDenGreeting(denGreetingLine(denAwayNews(greeting, askingIds), greeting.story));
      },
    });
  }, [fire, queryClient, trpc]);
}

interface DenBandProps {
  /** Where the session's newest build stands, or `idle` with no session. */
  readonly state: BuildState;
  /** The phone Den's own strip: the perch view of the room beside its name, line and bond, in place of the full band. */
  readonly strip: boolean;
}

function DenBandBody({ state, strip }: DenBandProps): ReactElement {
  const trpc = useTRPC();
  const companion = useCompanion();
  const motion = useDenPetMotion(companion, state);
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const arrival = useHatchArrival();
  const mood = denMood(companion);
  const look = denPetLook(companion.pet, useOwnSheetPack(ownSheetAssetId(companion.pet)));
  const name = companion.name ?? DEN_DEFAULT_PET_NAME;
  const bond = denBondProgress(companion.bond);
  const bondReadout = denBondReadout(DEN_BOND_TIER_LABELS[companion.bond.tier], companion.bond.xp, companion.bond.nextTierXp);
  const reaction = companion.asleep || DEN_STREAMING_STATES.has(state) ? null : companion.reaction;
  const line = reaction?.line ?? DEN_MOOD_LINES[mood];
  const scene = (
    <DenRoom
      room={denRoomFor(settings.config.buddy.denRoom, companion.stats)}
      asleep={companion.asleep}
      view={strip ? "perch" : "room"}
      familiarLeft={motion.left}
      fixed={{
        cocoon: <DenCocoon stage="husk" />,
        toy: <Sprite pack={COZY_PIXEL_ART.yarn} pose="play" label={null} size="pixel" />,
        ...(motion.care.food === null ? {} : { food: <Sprite pack={COZY_PIXEL_ART[DEN_FOOD_ART[motion.care.food]]} pose="play" label={null} size="pixel" /> }),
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
  );
  // The bar is thin and the number sits beside it, so a bond at its first step reads as a small bar and not a broken one.
  const bondMeter = (
    <Row gap="row" align="center" data-slot="den-bond">
      <Text voice="label">{DEN_BOND_LABEL}</Text>
      <Stack grow={true} minWidth="shrinks">
        <Meter kind="linear" label={DEN_BOND_LABEL} value={bond.value} max={bond.max} getAriaValueText={(): string => bondReadout} />
      </Stack>
      <Text voice="gloss">{bondReadout}</Text>
    </Row>
  );
  // An empty bond bar reads as broken, so the first step is named under it until the first experience lands.
  const bondHint =
    companion.bond.xp === 0 ? (
      <Text voice="gloss" ink="muted" data-slot="den-bond-hint">
        {DEN_BOND_START_HINT}
      </Text>
    ) : null;
  if (strip) {
    return (
      <Stack gap="row" data-slot="den-band-compact">
        <Row gap="row" align="center">
          <Stack width="controlCol">{scene}</Stack>
          <Stack gap="tight" grow={true} minWidth="shrinks">
            <Heading level={2}>{name}</Heading>
            <Text data-slot="den-line">{line}</Text>
          </Stack>
        </Row>
        <Stack gap="tight">
          {bondMeter}
          {bondHint}
        </Stack>
      </Stack>
    );
  }
  return (
    <Stack gap="block" data-slot="den-band">
      {scene}
      <Stack gap="tight">
        <Heading level={2}>{name}</Heading>
        <Text voice="gloss" ink="muted" clamp={2} data-slot="den-personality">
          {companion.personality}
        </Text>
        <Text data-slot="den-line">{line}</Text>
      </Stack>
      <Stack gap="tight">
        {bondMeter}
        {bondHint}
      </Stack>
    </Stack>
  );
}

// The full band is the one that greets: it shows whenever the familiar's pane does, and the phone strip reads the pose only,
// so the greeting's one line is stated once for both.
function DenBandScene({ state }: { readonly state: BuildState }): ReactElement {
  useVisitGreeting();
  return <DenBandBody state={state} strip={false} />;
}

function SessionBand({ sessionId, strip }: { readonly sessionId: BuddyBranchId; readonly strip: boolean }): ReactElement {
  const { state } = useDenSessionBuild(sessionId);
  return strip ? <DenBandBody state={state} strip={true} /> : <DenBandScene state={state} />;
}

/** The familiar's band: its scene, who it is, what it says, its bond and its care. */
export function DenBand({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return sessionId === null ? <DenBandScene state="idle" /> : <SessionBand sessionId={sessionId} strip={false} />;
}

/** The phone Den's strip over its list: the room's perch, the familiar's name and line, and its bond. */
export function DenCompactBand({ sessionId }: { readonly sessionId: BuddyBranchId | null }): ReactElement {
  return sessionId === null ? <DenBandBody state="idle" strip={true} /> : <SessionBand sessionId={sessionId} strip={true} />;
}

// What happened while the user was away, once the visit's greeting has said it; nothing when nothing did.
function AwayStory(): ReactElement | null {
  const greeting = useDenGreeting();
  return greeting === null || greeting === "" ? null : (
    <Section level={2} kicker={DEN_AWAY_HEADING} data-slot="den-away-story">
      <Text>{greeting}</Text>
    </Section>
  );
}

/** The Familiar tab: its care (a treat, play, mute, and the pet it wears), the away story, its stats and its lines. */
export function DenFamiliarTab(): ReactElement {
  const companion = useCompanion();
  return (
    <Stack gap="section" data-slot="den-familiar-tab">
      <Row gap="row" align="center" wrap={true} data-slot="den-care">
        <DenCareActions pet={companion.pet} />
      </Row>
      <AwayStory />
      <DenStats companion={companion} />
      <DenReactions />
    </Stack>
  );
}
