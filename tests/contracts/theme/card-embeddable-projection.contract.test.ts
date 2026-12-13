import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ThemeOverride } from "@orb/contracts/theme";
import { cardEmbeddableSubset, themeBackgroundSchema, themeOverrideSchema } from "@orb/contracts/theme";
import { ID_PREFIX } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const COMPLETE_OVERRIDE = {
  accent: "#bc784a",
  userBubble: { bg: "#102030", fg: "#eeeeee" },
  aiBubble: { bg: "#203040", fg: "#dddddd" },
  systemBubble: { bg: "#304050", fg: "#cccccc" },
  speaker: "#ca9856",
  dialogueColor: "#c0c0c0",
  narrationColor: "#b0b0b0",
  bodyColor: "#e0e0e0",
  font: "Georgia",
  radius: "full",
  background: "#121212",
  borderColor: "#565656",
} satisfies Required<ThemeOverride>;

test("every authored card appearance field survives the card projection", () => {
  expect(themeOverrideSchema.parse(COMPLETE_OVERRIDE)).toEqual(COMPLETE_OVERRIDE);
  expect(cardEmbeddableSubset(COMPLETE_OVERRIDE)).toEqual(COMPLETE_OVERRIDE);
});

test("a stored or imported override that still names density parses with the key stripped", () => {
  expect(themeOverrideSchema.parse({ ...COMPLETE_OVERRIDE, density: "compact" })).toStrictEqual(COMPLETE_OVERRIDE);
});

test("projection preserves absence and omits explicitly undefined fields", () => {
  expect(cardEmbeddableSubset({ accent: COMPLETE_OVERRIDE.accent })).toStrictEqual({ accent: COMPLETE_OVERRIDE.accent });
  expect(cardEmbeddableSubset({ accent: COMPLETE_OVERRIDE.accent, font: undefined, aiBubble: undefined })).toStrictEqual({
    accent: COMPLETE_OVERRIDE.accent,
  });
  expect(cardEmbeddableSubset({ accent: undefined })).toStrictEqual({});
  expect(cardEmbeddableSubset({})).toStrictEqual({});
});

test("a theme shares no key with appearance, so density and chat style stay viewer-owned", () => {
  const appearance = appearanceSettingsSchema.parse({ density: "compact", chatStyle: "flat" });
  const overlap = nonEmpty(Object.keys(themeOverrideSchema.shape)).filter((key) => Object.hasOwn(appearance, key));
  expect(overlap).toEqual([]);
  expect(appearance.density).toBe("compact");
  expect(appearance.chatStyle).toBe("flat");
  expect(themeOverrideSchema.parse({ chatStyle: "flat" })).toEqual({});
});

test("carried backgrounds keep their source but strip viewer treatment", ({ ids }) => {
  const source = {
    kind: "asset",
    externalUrl: "",
    assetId: ids.next(ID_PREFIX.asset),
    assetHash: "scene-content-hash",
    mime: "image/png",
    provenanceUrl: "https://example.com/scene.png",
  } as const;
  const treatment = { backgroundFit: "contain", backgroundBlur: 4 } as const;
  const appearance = appearanceSettingsSchema.parse(treatment);
  expect(appearance).toMatchObject(treatment);
  expect(themeBackgroundSchema.parse({ ...source, ...treatment, fit: "contain", dim: 0.4, blur: 4 })).toStrictEqual(source);
});
