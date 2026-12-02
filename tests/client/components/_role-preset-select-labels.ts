// The fake role and preset copy the composite's own suite mounts: no feature door, so the components tier proves
// only the narrowing and fallback the shared picker owns.
export const ROLE_PRESET_PICKER_STORY = {
  label: "Preset",
  chosenSlot: "role-preset-chosen",
  defaults: { label: "Role defaults", description: "The role's own sampling." },
  sameAsChat: { label: "Same as chat", description: "The active chat preset's sampling." },
  named: "Terse",
  deleted: "Gone",
} as const;
