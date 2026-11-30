---
name: ui-design
description: Lay out a surface that looks native in Orbweaver - spacing, text voices, one primary action, grouping, states, light and dark, and accessibility.
covers: PluginGapToken, PluginTextVoice, PluginBadgeIntent, PluginButtonVariant, PluginIconName, PluginIconNode
---

# Designing a surface

The host draws every node with Orbweaver's own components and tokens, so a surface follows the user's theme, density
and text size without extra work. Your job is the structure. These choices decide whether it reads as part of the app.

## Spacing

`gap` on `stack` and `row` takes a `PluginGapToken`. Pick by nesting, not by taste:

| Token | Between |
| - | - |
| `tight` | parts of one item: a glyph and its text, a label and its value |
| `field` | related controls in one group |
| `row` | rows of a list, items inside a group |
| `block` | groups inside a surface |
| `section` | named sections of a page |

A step bigger than the nesting calls for makes a surface look loose; a smaller one makes groups run together.

## Text

`text` takes a `PluginTextVoice`:

- `label` names one value.
- `body` is ordinary reading text. It is the default.
- `gloss` is the quiet second line that explains.

Name a group with a `section` and its `kicker`, not with a bold text line. Use `markdown` only for prose the plugin
did not compute, such as a model's answer.

## Grouping

- Group read-only content with `section`. Do not wrap it in anything that looks like a card.
- One level of grouping is enough. A section inside a section inside a section is noise.
- A `grid` is for media and choices you can pick. A list of facts is a `keyValue` or a `list`.

## One primary action

`PluginButtonVariant` is `neutral`, `outline` or `primary`. `primary` counts only at the `page` and `dialog` anchors,
and only for the first one in the surface. Give it to the one thing the person came to do. Everything else is neutral.

## Status and icons

- A `badge` `intent` (`PluginBadgeIntent`) carries meaning: `info`, `success`, `warning`, `danger`, or `neutral` for
  a plain tag. Never use a colour to decorate.
- `icon` names one glyph from `PluginIconName`. Without `label` it is decoration beside text. Give a `label` only
  when the icon is the only thing that says it. Trust and identity glyphs are not in the set on purpose.

## States

Every surface that loads data has three states, and each needs its own visible answer:

- loading: publish `loading: true` on a grid before the fetch, or a gloss line that says what is coming;
- empty: say why it is empty and what to do next ("Search to see results", not a blank area);
- populated.

Never leave a region silently empty; it reads as broken.

## Accessibility

- Every input has a `label` that names what it sets. A placeholder is not a label.
- Every `image` has `alt` that says what it shows, or `alt: ""` when it only decorates.
- Button labels are verbs that say the result: "Save the deck", not "OK".
- A destructive action is a `confirmButton` with a `confirmTitle` that names what is lost.
- Do not put essential words only in an icon or a colour.

## Light and dark

Never encode a colour in text or state. The host's components switch with the user's theme. In a frame, paint only
with the injected `--sandbox-*` variables (load `ui-frames`).
