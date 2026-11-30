import { CtIsolation } from "@orb/testkit/browser";
import { Avatar } from "@orb/ui/avatar";
import { Card } from "@orb/ui/card";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Stack } from "@orb/ui/layout";
import { Meter } from "@orb/ui/meter";
import type { PixelSceneBox } from "@orb/ui/pixel-scene";
import { PIXEL_SCENE_ROLES, PIXEL_SCENE_SHAPES, PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { WebSpinner } from "@orb/ui/spinner";
import { Sprite } from "@orb/ui/sprite";
import { Tabs, TabsList, TabsTab } from "@orb/ui/tabs";
import { Heading, Text } from "@orb/ui/text";
import type { ThemeScopeProps } from "@orb/ui/theme-scope";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement } from "react";
import { SPRITE_STORY_PACK } from "../sprite/sprite-story-pack.ts";
import { ACTOR_BOX, STAGE, SURFACE_CELL, SURFACE_ROWS } from "./pixel-scene-stage.ts";

/** A pixel kit composition: a layered scene with a wall, a sky window, decor, a rug and an actor (cropped to `view`), a name plate in the display face, pixel tabs, a round
 *  portrait, a pixel meter and a pixel loader. Inside a custom theme when `tokens` is given. */
export function PixelSceneStory({
  tokens,
  meterValue = 6,
  view,
}: {
  readonly tokens?: ThemeScopeProps["tokens"];
  readonly meterValue?: number;
  readonly view?: PixelSceneBox;
}): ReactElement {
  const body = (
    <Stack gap="block" padding="block">
      <Tabs defaultValue="first">
        <TabsList aria-label="Views">
          <TabsTab value="first" skin="pixel">
            First view
          </TabsTab>
          <TabsTab value="second" skin="pixel">
            Second view
          </TabsTab>
        </TabsList>
      </Tabs>
      <PixelScene
        width={STAGE.w}
        height={STAGE.h}
        {...(view === undefined ? {} : { view })}
        layers={{
          back: (
            <>
              <PixelSceneSlot box={{ x: 0, y: 0, w: 120, h: 60 }} paint={{ shape: "gingham", ground: "muted", ink: "tone" }} />
              <PixelSceneSlot box={{ x: 0, y: 60, w: 120, h: 30 }} paint={{ shape: "solid", ground: "secondary" }} />
              <PixelSceneSlot box={{ x: 6, y: 8, w: 36, h: 28 }} paint={{ shape: "sky", ground: "page" }} />
            </>
          ),
          mid: (
            <>
              <PixelSceneSlot box={{ x: 0, y: 0, w: 120, h: 14 }} name="lights">
                <Sprite pack={COZY_PIXEL_ART.stringLights} pose="play" label={null} size="pixel" />
                <Sprite pack={COZY_PIXEL_ART.bunting} pose="play" label={null} size="pixel" />
              </PixelSceneSlot>
              <PixelSceneSlot box={{ x: 14, y: 12, w: 16, h: 14 }} name="bird">
                <Sprite pack={COZY_PIXEL_ART.bird} pose="play" label={null} size="pixel" />
              </PixelSceneSlot>
              {/* Narrower than its art: the slot clips the art to its box. */}
              <PixelSceneSlot box={{ x: 90, y: 30, w: 10, h: 20 }} name="clipped">
                <Sprite pack={COZY_PIXEL_ART.plantSwaying} pose="play" label={null} size="pixel" />
              </PixelSceneSlot>
            </>
          ),
          floor: (
            <>
              <PixelSceneSlot box={{ x: 30, y: 64, w: 60, h: 22 }} paint={{ shape: "quilt", ground: "tone-tint", ink: "tone" }} />
              <PixelSceneSlot box={ACTOR_BOX} name="actor">
                <Stack gap="tight" align="center">
                  <Sprite pack={COZY_PIXEL_ART.emoteHappy} pose="play" label={null} size="pixel" />
                  <Sprite pack={SPRITE_STORY_PACK} pose="running" label="Scene actor" size="lg" />
                </Stack>
              </PixelSceneSlot>
            </>
          ),
          fore: (
            <>
              <PixelSceneSlot box={{ x: 96, y: 66, w: 20, h: 24 }} name="mug">
                <Sprite pack={COZY_PIXEL_ART.mugSteaming} pose="play" label={null} size="pixel" />
              </PixelSceneSlot>
            </>
          ),
        }}
      />
      <Card frame="bubble">
        <Stack gap="tight">
          <Card frame="plate">
            <Heading level={2} face="display">
              Name plate
            </Heading>
          </Card>
          <Text>A line said in the dialogue box.</Text>
        </Stack>
      </Card>
      <Avatar frame="pixel-round" alt="">
        <Sprite pack={SPRITE_STORY_PACK} pose="running" label={null} size="sm" />
      </Avatar>
      <Meter kind="linear" skin="pixel" label="Sample meter" value={meterValue} max={10} showValue={true} />
      <Meter kind="linear" skin="pixel" label="Low" value={1} max={10} dangerBelow={2} />
      <WebSpinner skin="pixel-leaf" label="Building" />
      <WebSpinner skin="pixel-hourglass" label="Queued" />
    </Stack>
  );
  return (
    <CtIsolation subject="Pixel scene and the pixel skins" isolates="The pixel kit's primitives and their theme tint, without application state">
      {tokens === undefined ? body : <ThemeScope tokens={tokens}>{body}</ThemeScope>}
    </CtIsolation>
  );
}

/** One slot per surface member, in three rows: every shape on a muted ground inked in tone, every ground role as a solid, and
 *  every ink role over a gingham on the page ground. The rows' paints differ in a way the CT's selectors read. */
export function PixelSceneSurfacesStory({
  toned = true,
  tokens,
}: {
  /** Whether the scene sits in a primary tone scope, as the Den's cards do; off leaves it in none. */
  readonly toned?: boolean;
  readonly tokens?: ThemeScopeProps["tokens"];
}): ReactElement {
  const place = (index: number, row: number): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } => ({
    x: index * SURFACE_CELL.step,
    y: row * SURFACE_CELL.step,
    w: SURFACE_CELL.size,
    h: SURFACE_CELL.size,
  });
  const scene = (
    <PixelScene
      width={PIXEL_SCENE_SHAPES.length * SURFACE_CELL.step}
      height={SURFACE_ROWS * SURFACE_CELL.step}
      layers={{
        back: (
          <>
            {PIXEL_SCENE_SHAPES.map((shape, index) => (
              <PixelSceneSlot key={`shape-${shape}`} box={place(index, 0)} paint={{ shape, ground: "muted", ink: "tone", weight: "strong" }} />
            ))}
            {PIXEL_SCENE_ROLES.map((role, index) => (
              <PixelSceneSlot key={`ground-${role}`} box={place(index, 1)} paint={{ shape: "solid", ground: role, ink: role }} />
            ))}
            {PIXEL_SCENE_ROLES.map((role, index) => (
              <PixelSceneSlot key={`ink-${role}`} box={place(index, 2)} paint={{ shape: "gingham", ground: "page", ink: role, weight: "strong" }} />
            ))}
          </>
        ),
      }}
    />
  );
  const framed = toned ? (
    <Card frame="soft" variant="soft" tone="primary">
      {scene}
    </Card>
  ) : (
    scene
  );
  return (
    <CtIsolation subject="Pixel scene surfaces" isolates="Every shape, ground role and ink role the scene paints with, without application state">
      {/* The tone and tone-tint roles read the surrounding tone scope, as the Den's own card does. */}
      {tokens === undefined ? framed : <ThemeScope tokens={tokens}>{framed}</ThemeScope>}
    </CtIsolation>
  );
}
