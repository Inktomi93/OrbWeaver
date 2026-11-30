// The buddy's corner of the Den, drawn as a cozy pixel game screen: the pet in its habitat with decor and a mood emote,
// a dialogue box with its portrait, name plate and line, and a stat panel with its build state, bond, stats and the
// session's context. All of it is the companion as the server works it out (`buddy.companion`); the habitat reads no
// prose. Every picture is decoration beside text that says the same thing, except the pet itself, which is named.

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Avatar } from "@orb/ui/avatar";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { Meter } from "@orb/ui/meter";
import { PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { Sprite } from "@orb/ui/sprite";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { StatusChip } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useFeedBuddy } from "../hooks/use-buddy-mutations.ts";
import { ownSheetAssetId, useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import {
  BUDDY_AVATAR_LABEL,
  DEN_BOND_LABEL,
  DEN_CONTEXT_LABEL,
  DEN_DEFAULT_PET_NAME,
  DEN_FEED_ACTION,
  DEN_STATS_NAME,
  denBondReadout,
  denContextReadout,
} from "../lib/buddy-copy.ts";
import type { BuildState } from "../lib/den-model.ts";
import {
  BUILD_STATE_VOCABULARY,
  DEN_BOND_TIER_LABELS,
  DEN_MOOD_EMOTE,
  DEN_MOOD_LINES,
  DEN_STAT_LABELS,
  denBondProgress,
  denMood,
  denPose,
  denStatScale,
} from "../lib/den-model.ts";
import type { DenPetLook } from "../lib/den-pet.ts";
import { denPetLook } from "../lib/den-pet.ts";
import { DenChangePet } from "./den-change-pet.tsx";
import { DenSleep } from "./den-sleep.tsx";

interface PetProps {
  readonly look: DenPetLook;
  readonly pose: BuddyPose;
  readonly label: string | null;
  readonly frame?: number;
}

function Pet({ look, pose, label, frame }: PetProps): ReactElement {
  const held = frame === undefined ? {} : { frame };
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

export interface DenPerchProps {
  readonly sessionId: BuddyBranchId;
  readonly state: BuildState;
  /** What happened while the user was away, said once per visit; empty when nothing did. */
  readonly greeting: string;
}

export function DenPerch({ sessionId, state, greeting }: DenPerchProps): ReactElement {
  const trpc = useTRPC();
  const feed = useFeedBuddy({ trpc, invalidation: useInvalidation() });
  const { data: context } = useSuspenseQuery(trpc.buddy.context.queryOptions({ sessionId }));
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  const mood = denMood(companion);
  const look = denPetLook(companion.pet, useOwnSheetPack(ownSheetAssetId(companion.pet)));
  const name = companion.name ?? DEN_DEFAULT_PET_NAME;
  const bond = denBondProgress(companion.bond);
  const statScale = denStatScale(companion.stats);
  const teaFrames = COZY_PIXEL_ART.meterTeaMug.rows.play.frames;
  const line = greeting === "" ? DEN_MOOD_LINES[mood] : greeting;
  return (
    <Stack gap="block" data-slot="den-perch">
      <PixelScene>
        <PixelSceneSlot anchor="across">
          <Sprite pack={COZY_PIXEL_ART.stringLights} pose="play" label={null} size="pixel" />
          <Sprite pack={COZY_PIXEL_ART.bunting} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
        {companion.asleep ? null : (
          <PixelSceneSlot anchor="sky-end">
            <Sprite pack={COZY_PIXEL_ART.bird} pose="play" label={null} size="pixel" />
          </PixelSceneSlot>
        )}
        <PixelSceneSlot anchor="ground-start">
          <Sprite pack={companion.asleep ? COZY_PIXEL_ART.catSleeping : COZY_PIXEL_ART.plantSwaying} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
        <PixelSceneSlot anchor="ground-center">
          <Stack gap="tight" align="center">
            <Sprite pack={COZY_PIXEL_ART[DEN_MOOD_EMOTE[mood]]} pose="play" label={null} size="pixel" />
            <Pet look={look} pose={denPose(state, companion)} label={BUDDY_AVATAR_LABEL} />
          </Stack>
        </PixelSceneSlot>
        <PixelSceneSlot anchor="ground-end">
          <Sprite pack={COZY_PIXEL_ART.mugSteaming} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
      </PixelScene>

      <Card frame="bubble">
        <Row gap="row" align="center">
          <Avatar frame="pixel-round" alt="">
            <Pet look={look} pose="idle" label={null} frame={0} />
          </Avatar>
          <Stack gap="tight">
            <Card frame="plate">
              <Heading level={2} face="display">
                {name}
              </Heading>
            </Card>
            <Text voice="gloss" ink="muted" data-slot="den-personality">
              {companion.personality}
            </Text>
            <Text>{line}</Text>
          </Stack>
        </Row>
      </Card>

      <Card frame="panel">
        <Stack gap="block">
          <Row gap="row" align="center" justify="between" wrap={true}>
            <StatusChip vocabulary={BUILD_STATE_VOCABULARY} status={state} />
            <Button
              variant="outline"
              size="sm"
              loading={feed.isPending}
              onClick={(): void => {
                // useFeedBuddy carries its errorToast.
                feed.mutateAsync().catch(rethrowUnlessTrpcFailure);
              }}
            >
              {DEN_FEED_ACTION}
            </Button>
          </Row>
          <Meter
            kind="linear"
            skin="pixel"
            label={DEN_BOND_LABEL}
            showValue={true}
            value={bond.value}
            max={bond.max}
            formatValue={(): string => denBondReadout(DEN_BOND_TIER_LABELS[companion.bond.tier], companion.bond.xp, companion.bond.nextTierXp)}
          />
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
            />
          </Row>
        </Stack>
      </Card>

      <DenChangePet pet={companion.pet} />
      <DenSleep />
    </Stack>
  );
}
