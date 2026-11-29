import { CtIsolation } from "@orb/testkit/browser";
import { Avatar } from "@orb/ui/avatar";
import { Card } from "@orb/ui/card";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Stack } from "@orb/ui/layout";
import { Meter } from "@orb/ui/meter";
import { PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { WebSpinner } from "@orb/ui/spinner";
import { Sprite } from "@orb/ui/sprite";
import { Tabs, TabsList, TabsTab } from "@orb/ui/tabs";
import { Heading, Text } from "@orb/ui/text";
import type { ThemeScopeProps } from "@orb/ui/theme-scope";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement } from "react";
import { SPRITE_STORY_PACK } from "../sprite/sprite-story-pack.ts";

/** A pixel kit composition: a scene with decor and an actor, a name plate in the display face, pixel tabs, a round
 *  portrait, a pixel meter and a pixel loader. Inside a custom theme when `tokens` is given. */
export function PixelSceneStory({ tokens, meterValue = 6 }: { readonly tokens?: ThemeScopeProps["tokens"]; readonly meterValue?: number }): ReactElement {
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
      <PixelScene>
        <PixelSceneSlot anchor="across">
          <Sprite pack={COZY_PIXEL_ART.stringLights} pose="play" label={null} size="pixel" />
          <Sprite pack={COZY_PIXEL_ART.bunting} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
        <PixelSceneSlot anchor="sky-end">
          <Sprite pack={COZY_PIXEL_ART.bird} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
        <PixelSceneSlot anchor="ground-start">
          <Sprite pack={COZY_PIXEL_ART.plantSwaying} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
        <PixelSceneSlot anchor="ground-center">
          <Stack gap="tight" align="center">
            <Sprite pack={COZY_PIXEL_ART.emoteHappy} pose="play" label={null} size="pixel" />
            <Sprite pack={SPRITE_STORY_PACK} pose="running" label="Scene actor" size="lg" />
          </Stack>
        </PixelSceneSlot>
        <PixelSceneSlot anchor="ground-end">
          <Sprite pack={COZY_PIXEL_ART.mugSteaming} pose="play" label={null} size="pixel" />
        </PixelSceneSlot>
      </PixelScene>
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
