/**
 * `@orb/ui/cozy-pixel` — the illustrations of the Cozy Pixel UI kit (CC0, `LICENSE.txt` beside this file), each a
 * one-row strip played as a sprite pack with one pose, `play`. They are content and keep the colors the kit drew. The
 * kit's framed shapes ship as masks the pixel frame utilities tint, never through this module. `pnpm art:cozy-pixel`
 * (`tooling/src/art/cozy-pixel.ts`) cuts the strips and writes `catalog.json`.
 */

import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack, parseSpriteAtlas } from "@orb/kit/sprite-atlas";
import { MS_PER_SECOND } from "@orb/kit/time";
import catalog from "./catalog.json" with { type: "json" };

export const COZY_PIXEL_ILLUSTRATIONS = [
  "emoteHappy",
  "emoteDots",
  "emoteQuestion",
  "emoteStar",
  "emoteMusic",
  "emoteLove",
  "emoteSweat",
  "emoteAngry",
  "emoteExclaim",
  "emoteSleepy",
  "loaderLeaf",
  "loaderHourglass",
  "catSleeping",
  "plantSwaying",
  "mugSteaming",
  "bird",
  "stringLights",
  "bunting",
  "meterTeaMug",
  "meterCandle",
] as const;
export type CozyPixelIllustration = (typeof COZY_PIXEL_ILLUSTRATIONS)[number];

/** The one pose a strip plays. A step meter holds one frame of it instead (`Sprite`'s `frame`). */
export type CozyPixelPose = "play";

// The strip files are kebab-case spellings of the names; the catalog rows use the names themselves.
const fileOf = (name: CozyPixelIllustration): string => name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);

function strip(name: CozyPixelIllustration): SpritePack<CozyPixelPose> {
  const entry = catalog[name];
  const frameMs = Math.round(MS_PER_SECOND / entry.fps);
  const atlas = parseSpriteAtlas({
    contract: "cozy-pixel-strip",
    cell: { width: entry.w, height: entry.h },
    columns: entry.frames,
    rows: 1,
    width: entry.w * entry.frames,
    height: entry.h,
    states: [{ name: "play", row: 0, frames: entry.frames, ["durations_ms"]: Array.from({ length: entry.frames }, () => frameMs) }],
  });
  return defineSpritePack<CozyPixelPose>({ url: new URL(`./sprites/${fileOf(name)}.png`, import.meta.url).href, atlas, poses: { play: "play" } });
}

/** Every illustration as a playable pack, parsed at import so a strip that disagrees with its catalog row fails on load. */
export const COZY_PIXEL_ART = {
  emoteHappy: strip("emoteHappy"),
  emoteDots: strip("emoteDots"),
  emoteQuestion: strip("emoteQuestion"),
  emoteStar: strip("emoteStar"),
  emoteMusic: strip("emoteMusic"),
  emoteLove: strip("emoteLove"),
  emoteSweat: strip("emoteSweat"),
  emoteAngry: strip("emoteAngry"),
  emoteExclaim: strip("emoteExclaim"),
  emoteSleepy: strip("emoteSleepy"),
  loaderLeaf: strip("loaderLeaf"),
  loaderHourglass: strip("loaderHourglass"),
  catSleeping: strip("catSleeping"),
  plantSwaying: strip("plantSwaying"),
  mugSteaming: strip("mugSteaming"),
  bird: strip("bird"),
  stringLights: strip("stringLights"),
  bunting: strip("bunting"),
  meterTeaMug: strip("meterTeaMug"),
  meterCandle: strip("meterCandle"),
} as const satisfies Record<CozyPixelIllustration, SpritePack<CozyPixelPose>>;
