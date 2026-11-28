---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: ui
lane: wt/agent-a443c924bc3c4031b
plan: unwired-code
---

# Delete the ui members nothing reads that the unwired judge pass found

## What

- `UnboundedScrollHeightError.seal` (packages/ui/src/lib/virtual-gap.ts): only the virtual-list story reads it (tests/ui/primitives/virtual-list/\_virtual-list-stories.tsx:136); the class is told apart by type, and the message at ui lib/virtual-gap.ts:60 already names the seal; the story asserts the type and message instead
- `FileDropzonePropsBase.className` (packages/ui/src/primitives/file-dropzone/file-dropzone.tsx): owner ruling: className on @orb/ui is layout only, delete it where nothing passes it; no caller passes it
- `SectionHeading.hint` (packages/ui/src/layout/section.tsx): no Section caller passes hint (the graph finds no write; rg finds no `hint=` on a Section opening); the HintTrigger branch at ui layout/section.tsx:58,92 never runs; same ground as the owner unused-knob drops
- `ToggleBaseProps.className` (packages/ui/src/primitives/toggle/toggle.tsx): owner ruling (className on @orb/ui goes where nothing passes it); no caller passes it
- `ToggleGroupPropsBase.className` (packages/ui/src/primitives/toggle-group/toggle-group.tsx): owner ruling (className on @orb/ui goes where nothing passes it); no caller passes it
- `ListRowPropsBase.data-disabled` (packages/ui/src/primitives/list-row/list-row\.tsx): only tests pass it (four test writers); no product caller sets it, and ListRow derives its own disabled state
- `SandboxFramePropsBase.complete` (packages/ui/src/content/sandbox-frame/sandbox-frame.tsx): no production caller passes it; streaming goes through ReplyFrame (scout a5b500)
- `BackgroundLayerPropsBase.children` (packages/ui/src/primitives/background-layer/background-layer.tsx): no caller nests children in a BackgroundLayer; the render at ui primitives/background-layer/background-layer.tsx:48 forwards an always-undefined value
- `RevealGateNaming.label` (packages/ui/src/primitives/reveal-gate/reveal-gate.tsx): every caller names the gate through subject; the label variant is never written

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
