// The two OS preferences (reduced motion, increased contrast) are `system | on | off`,
// defaulting to `system`; a stored boolean from the two-way reduced-motion setting parses forward through the schema.

import { USER_SETTINGS_SCHEMA_VERSION } from "@orb/contracts/settings";
import { appearanceSettingsSchema, OS_PREFERENCE_MODES } from "@orb/contracts/settings/appearance";
import { expect, test } from "@orb/testkit/node";
import { userSettingsConfig } from "#server/domain/settings/codec/user-settings.ts";

test("a fresh account follows the system for both preferences", () => {
  const parsed = appearanceSettingsSchema.parse({});
  expect([parsed.reducedMotion, parsed.increasedContrast]).toEqual(["system", "system"]);
});

test.for([
  [true, "on"],
  [false, "system"],
] as const)("a stored reducedMotion %s reads as %s", ([stored, mode]) => {
  expect(appearanceSettingsSchema.parse({ reducedMotion: stored }).reducedMotion).toBe(mode);
});

test("a stored user settings blob with the old boolean is read intact, so the next save keeps the user's other settings", () => {
  // The stored version column, as `domain/settings/persistence/queries.ts` passes it.
  const outcome = userSettingsConfig.parseOutcome({ appearance: { reducedMotion: true, fontScale: 1.25 } }, USER_SETTINGS_SCHEMA_VERSION);
  expect(outcome.intact).toBe(true);
  expect(outcome.value.appearance.reducedMotion).toBe("on");
  expect(outcome.value.appearance.fontScale).toBe(1.25);
});

test.for(OS_PREFERENCE_MODES)("each mode %s round-trips on every preference", (mode) => {
  const parsed = appearanceSettingsSchema.parse({ reducedMotion: mode, increasedContrast: mode });
  expect([parsed.reducedMotion, parsed.increasedContrast]).toEqual([mode, mode]);
});

test("an unreadable value heals to system rather than overriding the OS", () => {
  const parsed = appearanceSettingsSchema.parse({ reducedMotion: "always", increasedContrast: true });
  expect([parsed.reducedMotion, parsed.increasedContrast]).toEqual(["system", "system"]);
});

test("reading defaults leave typography and quote treatment intact", () => {
  const parsed = appearanceSettingsSchema.parse({});
  expect({ chatStyle: parsed.chatStyle, avatarSize: parsed.avatarSize, avatarShape: parsed.avatarShape }).toEqual({
    chatStyle: "flat",
    avatarSize: "sm",
    avatarShape: "rounded",
  });
  expect({
    fontScale: parsed.fontScale,
    lineHeight: parsed.readingLineHeight,
    colorQuotedSpeech: parsed.colorQuotedSpeech,
    blurSurfaces: parsed.blurSurfaces,
  }).toEqual({
    fontScale: 1,
    lineHeight: 1.55,
    colorQuotedSpeech: true,
    blurSurfaces: ["panels", "composer", "modals"],
  });
});

test("existing reading overrides survive parsing without a migration", () => {
  const appearance = { chatStyle: "bubble", avatarSize: "lg", avatarShape: "round", fontScale: 1.25, readingLineHeight: 1.8 } as const;
  const outcome = userSettingsConfig.parseOutcome({ appearance }, USER_SETTINGS_SCHEMA_VERSION);
  expect(outcome.intact).toBe(true);
  expect(outcome.value.appearance).toMatchObject(appearance);
});
