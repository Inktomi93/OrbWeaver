import type { CatalogGroup } from "./types.ts";

export const APPEARANCE_CATALOG = {
  ["looks"]: {
    label: "Looks",
    settingsSection: "theme",
    keywords: ["theme", "palette", "color", "dark", "light", "appearance"],
    teach: {
      summary:
        "Picking a look applies it right away; there is no mode to enter or leave. Shipped and self-made themes live in ONE collection and wear the same card; whether a theme shipped with the app is a property of that theme, not a different kind of thing.",
      affects: ["the whole app's palette, on this account everywhere you sign in"],
    },
    settings: {
      ["shipped-looks"]: {
        label: "Themes",
        key: "selectedThemeId",
        keywords: ["hearth", "mocha", "light", "built-in", "default", "switch theme", "custom", "imported", "my themes", "apply", "export", "delete"],
        teach: {
          summary:
            "Every theme, in one place and in one shape. The ones that ship with the app and the ones you build or import. Picking one applies it. What differs is what a theme LETS you do: a shipped theme can be applied, duplicated and exported; one of yours adds editing and deleting.",
          affects: ["the whole app's palette, on this account everywhere you sign in"],
          related: [{ group: "appearance", sub: "looks", setting: "theme-builder" }],
        },
      },
      ["theme-builder"]: {
        label: "Theme builder",
        keywords: ["builder", "editor", "custom css", "accent", "new theme", "customize colors"],
        teach: {
          summary:
            "Starts from the look you are on and opens every token. Saving mints a NAMED THEME of yours. It never edits the shipped look, and there is no freestanding color knob anywhere else: a color decision always becomes a theme.",
          affects: ["a new card in the collection above; the app only changes when you apply it"],
          related: [{ group: "appearance", sub: "looks", setting: "shipped-looks" }],
        },
      },
    },
  },
  ["message-style"]: {
    label: "Message style",
    settingsSection: "appearance",
    teach: {
      summary: "The shape of every message: bubbles, flat rows, document flow or the immersive skins, plus quoted-speech coloring and auto-fixed formatting.",
      affects: ["message row anatomy and text rendering in every chat, on this account"],
    },
    settings: {
      ["chat-style"]: {
        label: "Chat display",
        key: "chatStyle",
        keywords: ["bubble", "flat", "document", "immersive", "echo", "whisper", "ripple"],
        teach: {
          summary: "How every message in the transcript is shaped. Bubbles, flat rows, document flow, or the immersive skins.",
          affects: ["the anatomy of every message row, in every chat"],
        },
      },
      ["color-quoted-speech"]: {
        label: "Color quoted speech",
        key: "colorQuotedSpeech",
        keywords: ["dialogue", "quotes", "speech"],
        teach: {
          summary:
            "Tints “quoted speech” with the theme's dialogue color (SillyTavern-style). A character's own theme wins. Off renders quotes in the body color.",
          affects: ["quoted dialogue in every message"],
        },
      },
      ["auto-fix-markdown"]: {
        label: "Auto-fix unfinished formatting",
        key: "autoFixMarkdown",
        keywords: ["markdown", "italic", "bold", "asterisk"],
        teach: {
          summary: "Closes a dangling *italic*/**bold** on settled messages (SillyTavern-style). Off keeps a lone asterisk (e.g. a censored word) literal.",
          affects: ["how settled messages render", "never the stored text itself"],
        },
      },
    },
  },
  ["avatars"]: {
    label: "Avatars",
    settingsSection: "appearance",
    keywords: ["portrait", "picture"],
    teach: {
      summary: "Speaker portrait knobs: visibility, size, frame shape, aspect ratio and accent ring.",
      affects: ["avatar frames on every message row, in every chat, on this account"],
    },
    settings: {
      ["show-avatars"]: {
        label: "Show avatars in chat",
        key: "showInChatAvatars",
        teach: { summary: "Hide to show only the speaker's name on each message.", affects: ["every message row, in every chat"] },
      },
      ["avatar-size"]: {
        label: "Avatar size",
        key: "avatarSize",
        teach: { summary: "How large each speaker's avatar renders beside their messages.", affects: ["avatar boxes in every chat"] },
      },
      ["avatar-shape"]: {
        label: "Avatar shape",
        key: "avatarShape",
        teach: { summary: "Round or square avatar frames.", affects: ["avatar frames in every chat"] },
      },
      ["avatar-aspect"]: {
        label: "Avatar aspect",
        key: "avatarAspect",
        teach: {
          summary: "Portrait reserves a taller box. The immersive VN-style modes use it.",
          affects: ["avatar boxes in every chat", "the immersive chat displays most of all"],
          related: [{ group: "appearance", sub: "message-style", setting: "chat-style" }],
        },
      },
      ["avatar-ring"]: {
        label: "Avatar ring",
        key: "avatarRing",
        teach: { summary: "An accent ring around each avatar, or none.", affects: ["avatar frames in every chat"] },
      },
    },
  },
  ["sizing"]: {
    label: "Sizing",
    settingsSection: "appearance",
    teach: {
      summary: "Global layout knobs: chat column width, text scale, density and surface elevation.",
      affects: ["the entire app's spacing and depth, on this account"],
    },
    settings: {
      ["chat-width"]: {
        label: "Chat width (%)",
        key: "chatWidthPct",
        keywords: ["width", "column", "reading"],
        teach: {
          summary: "How wide the reading column may grow on large screens. Narrower columns are easier to read; wider ones fit more of a long turn.",
          affects: ["the chat reading column on large screens", "nothing below the width where the column already fills the pane"],
        },
      },
      ["font-scale"]: {
        label: "Text size",
        key: "fontScale",
        keywords: ["font", "scale", "zoom"],
        teach: {
          summary: "A global multiplier for all text (1 = default). The whole app scales together.",
          affects: ["every piece of text in the app"],
          related: [{ group: "appearance", sub: "reading-typography", setting: "body-scale" }],
        },
      },
      ["density"]: {
        label: "Density",
        key: "density",
        keywords: ["compact", "comfortable", "spacing"],
        teach: {
          summary: "Compact tightens spacing throughout the app; Comfortable keeps the default breathing room.",
          affects: ["row heights and padding across every panel and list"],
        },
      },
      ["elevation"]: {
        label: "Surface elevation",
        key: "elevation",
        keywords: ["layered", "depth", "flat", "hairline"],
        teach: {
          summary: "Flat parts the regions with hairlines; Layered drops them for a brightness ladder. Clickable cards and panels never cast a shadow.",
          affects: ["panel backgrounds and region borders app-wide"],
        },
      },
    },
  },
  ["message-details"]: {
    label: "Message details & actions",
    settingsSection: "appearance",
    navLabel: "Message details",
    keywords: ["metadata"],
    teach: {
      summary: "Per-message metadata chips (timestamps, token count, cost, model, reasoning icon) and the action cluster (edit/fork/delete/copy).",
      affects: ["message chrome and hover actions in every chat, on this account"],
    },
    settings: {
      ["show-timestamps"]: {
        label: "Show timestamps",
        key: "showTimestamps",
        keywords: ["time", "date"],
        teach: { summary: "A time chip on every message.", affects: ["message chrome in every chat"] },
      },
      ["show-message-id"]: {
        label: "Show message ID",
        key: "showMessageId",
        teach: { summary: "The message's stable id, for scripting and reference.", affects: ["message chrome in every chat"] },
      },
      ["show-model"]: {
        label: "Show model",
        key: "showModelIcon",
        teach: {
          summary: "Credits the model, provider and connection that generated each reply, in its actions row on hover.",
          affects: ["assistant messages' hover chrome"],
        },
      },
      ["show-token-count"]: {
        label: "Show token count",
        key: "showTokenCount",
        keywords: ["tokens", "usage"],
        teach: { summary: "The message's token usage, when known.", affects: ["message chrome in every chat"] },
      },
      ["show-generation-time"]: {
        label: "Show generation time",
        key: "showGenerationTimer",
        keywords: ["timer", "duration"],
        teach: { summary: "How long the model took to generate the message, when known.", affects: ["assistant messages' chrome"] },
      },
      ["show-generation-cost"]: {
        label: "Show generation cost",
        key: "showGenerationCost",
        keywords: ["cost", "price", "spend"],
        teach: {
          summary: "A click-to-reveal per-message cost, settled on demand against OpenRouter.",
          affects: ["assistant messages' chrome, on OpenRouter connections"],
        },
      },
      ["show-reasoning"]: {
        label: "Show reasoning icon",
        key: "showLLMReasoningIcon",
        keywords: ["thinking", "reasoning"],
        teach: { summary: "A small glyph on the reasoning disclosure, alongside its Thinking/Thought label.", affects: ["reasoning-capable models' messages"] },
      },
      ["message-actions"]: {
        label: "Action cluster",
        key: "messageActions",
        keywords: ["edit", "delete", "fork", "copy", "hide", "hover"],
        teach: {
          summary:
            "Edit/hide/fork/delete/copy: shown on hover (default) or always. On a touch screen there is no hover, so the actions always show there whatever this says.",
          affects: ["every message row's action affordances on a mouse or trackpad"],
        },
      },
    },
  },
  ["background"]: {
    label: "Background",
    settingsSection: "appearance",
    keywords: ["wallpaper", "photo", "image"],
    teach: {
      summary: "A decorative photo layer behind the entire app, dimmed by a scrim so text stays readable. Pick a bundled scene or upload your own.",
      affects: ["the wallpaper behind every panel, on this account everywhere you sign in"],
    },
    settings: {
      ["background-image"]: {
        label: "Background image",
        keywords: ["photo", "wallpaper"],
        teach: {
          summary: "A decorative photo behind the app, with a scrim so text stays readable. Pick a bundled scene or one from your own library.",
          affects: ["the layer behind every panel, on this account everywhere you sign in"],
          related: [{ group: "appearance", sub: "effects", setting: "frosted-glass" }],
        },
      },
      ["background-fit"]: {
        label: "Fit",
        key: "backgroundFit",
        keywords: ["cover", "contain", "stretch"],
        teach: {
          summary: "How the picked image maps onto the window: fill and crop, letterbox, actual size, or stretch.",
          affects: ["the background layer only"],
        },
      },
      ["background-blur"]: {
        label: "Image blur",
        key: "backgroundBlur",
        teach: { summary: "Softens the photo itself; the darkening scrim above stays sharp.", affects: ["the background image only"] },
      },
    },
  },
  ["accessibility"]: {
    label: "Accessibility",
    settingsSection: "appearance",
    keywords: ["a11y", "motion", "contrast", "transparency"],
    teach: {
      summary: "The app's answer to your device's motion, contrast and transparency settings.",
      affects: ["animation, contrast and glass app-wide, on this account"],
    },
    settings: {
      ["reduced-motion"]: {
        label: "Reduce motion",
        key: "reducedMotion",
        keywords: ["animation", "transition", "accessibility", "motion"],
        teach: {
          summary:
            "System follows your device's reduced-motion setting. On freezes animations and transitions; Off keeps them even when the device asks for less motion.",
          affects: ["animations and transitions app-wide, including portals and the boot veil"],
        },
      },
      ["increased-contrast"]: {
        label: "Increase contrast",
        key: "increasedContrast",
        keywords: ["contrast", "borders", "accessibility", "legibility"],
        teach: {
          summary:
            "System follows your device's increase-contrast setting. On draws stronger edges, a denser glass fill and drops the texture; Off keeps the standard look even when the device asks for more contrast.",
          affects: ["panel, composer and dialog edges on large screens", "the glass fill and the texture overlay"],
        },
      },
      ["follow-system-transparency"]: {
        label: "Follow the device's reduced transparency",
        key: "followSystemTransparency",
        keywords: ["transparency", "glass", "blur", "solid", "accessibility"],
        teach: {
          summary: "On, glass surfaces go solid when your device asks for reduced transparency. Off keeps the glass you chose in Frosted glass even then.",
          affects: ["every glass surface while the device asks for reduced transparency"],
        },
      },
    },
  },
  ["reading-typography"]: {
    label: "Reading typography",
    settingsSection: "appearance",
    keywords: ["text", "prose", "font"],
    teach: {
      summary:
        "Fine-grained control over how message text reads: line spacing, letter spacing, message-body scaling and justification. Paragraph gaps follow the line spacing and speaker names follow the message size.",
      affects: ["message body and speaker-name text in every chat, on this account"],
    },
    settings: {
      ["line-height"]: {
        label: "Line spacing",
        key: "readingLineHeight",
        keywords: ["leading", "spacing", "line height", "paragraph"],
        teach: {
          summary: "Spacing between lines of message text. The gap between paragraphs grows and shrinks with it.",
          affects: ["message body text in every chat", "the gap between paragraphs"],
        },
      },
      ["letter-spacing"]: {
        label: "Letter spacing",
        key: "readingLetterSpacing",
        keywords: ["tracking", "kerning"],
        teach: { summary: "Tracking applied to message text, in em.", affects: ["message body text in every chat"] },
      },
      ["body-scale"]: {
        label: "Message text size",
        key: "readingBodyScale",
        teach: {
          summary: "A multiplier on message body text, independent of the global text size. Speaker names scale with it.",
          affects: ["message body and speaker-name text only; the rest of the app keeps the global size"],
          related: [{ group: "appearance", sub: "sizing", setting: "font-scale" }],
        },
      },
      ["justify"]: {
        label: "Justify message text",
        key: "justifyBodyText",
        keywords: ["align", "manuscript", "cjk", "chinese", "japanese", "korean"],
        teach: {
          summary:
            "Aligns both edges of wrapped message text. Suits Chinese, Japanese and Korean text; English justified on a narrow column opens wide gaps between words.",
          affects: ["paragraph edges in every chat"],
        },
      },
    },
  },
  ["effects"]: {
    label: "Effects",
    settingsSection: "appearance",
    teach: {
      summary: "Surface treatments layered over the app: frosted-glass blur, a texture overlay and accent tinting.",
      affects: ["panels, dialogs, composer and message text across the app, on this account"],
    },
    settings: {
      ["frosted-glass"]: {
        label: "Frosted glass",
        key: "blurSurfaces",
        keywords: ["blur", "glass", "backdrop"],
        teach: {
          summary:
            "Backdrop blur plus a translucent fill on the surfaces you pick. Light themes keep dialogs solid so their text stays readable. Messages carry glass poorly (scrolling prose over blur), so they stay off unless you opt in. When your device asks for reduced transparency, every surface stays solid.",
          affects: ["the panels, topbar, dialogs and composer you switch on", "readability over a background image"],
          related: [{ group: "appearance", sub: "background", setting: "background-image" }],
        },
      },
      ["surface-texture"]: {
        label: "Texture",
        key: "surfaceTexture",
        keywords: ["grain", "film", "noise", "surface"],
        teach: {
          summary:
            "A subtle film-grain overlay across the whole app that breaks up flat-color banding. Off by default; dropped automatically if your system asks for higher contrast.",
          affects: ["every surface in the app"],
        },
      },
      ["accent-tint"]: {
        label: "Tint the UI with the accent color",
        key: "enableThemeColorization",
        keywords: ["accent", "color", "border", "hairline"],
        teach: {
          summary: "Retints borders and hairlines across panels, dialogs, and the composer from your accent color.",
          affects: ["borders and hairlines app-wide"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
