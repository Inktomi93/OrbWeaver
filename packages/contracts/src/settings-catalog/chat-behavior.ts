import type { CatalogGroup } from "./types.ts";

// The ids another feature opens by address, so each lives here rather than in two features.

/** The message-handling section and the viewer's card-script consent in it, which a row's trust notice opens from the transcript
 *  and from the game's card archive. */
export const MESSAGE_HANDLING_CONFIG_SUB = "message-handling";
export const RUN_CARD_SCRIPTS_CONFIG_SETTING = "run-card-scripts";

export const CHAT_BEHAVIOR_CATALOG = {
  [MESSAGE_HANDLING_CONFIG_SUB]: {
    label: "Chat & message handling",
    settingsSection: "chat",
    navLabel: "Message handling",
    keywords: ["send", "continue", "keyboard", "temporary"],
    teach: {
      summary:
        "Composer keyboard grammar (Enter to send), empty-send behavior, auto-continue rounds, swipe navigation, stopping strings and temporary chat retention.",
      affects: ["the composer and message lifecycle in every chat, on this account"],
    },
    settings: {
      ["enter-sends"]: {
        label: "Enter to send",
        key: "enterSends",
        keywords: ["enter", "keyboard", "newline", "shortcut"],
        teach: {
          summary: "Off makes Enter insert a newline; ⌘/Ctrl+Enter always sends, and Shift+Enter is always a newline.",
          affects: ["the composer's keyboard grammar, in every chat"],
        },
      },
      ["empty-enter-replies"]: {
        label: "Empty Enter asks for a reply",
        key: "emptyEnterReplies",
        keywords: ["enter", "send", "generate", "continue", "extend", "empty", "prompt"],
        teach: {
          summary:
            "With an empty composer, Enter extends the last reply when the model spoke last, and prompts a new reply otherwise (a fresh chat, or your own message last). Off makes an empty Enter do nothing. The ▷ generate button works either way.",
          affects: ["what an empty-composer Enter or Send does"],
        },
      },
      ["auto-continue-rounds"]: {
        label: "Auto-continue rounds",
        key: "autoContinueRounds",
        keywords: ["auto-continue", "continue", "rounds", "limit", "follow-up", "length", "cap"],
        teach: {
          summary:
            "When a reply stops at the length cap, fires up to this many follow-up continues automatically. 0 turns auto-continue off. A model that always hits the cap wants a bigger reply limit, not more rounds.",
          affects: ["every reply that stops at the length cap"],
        },
      },
      ["auto-swipe"]: {
        label: "Auto-swipe short replies",
        key: "autoSwipe",
        keywords: ["swipe", "regenerate", "retry", "blacklist", "minimum", "phrases"],
        teach: {
          summary:
            "When a reply is too short or hits a blacklisted phrase, regenerates it once automatically. The minimum length and the phrase list live under this switch.",
          affects: ["every incoming reply, once per send"],
        },
      },
      ["custom-stopping-strings"]: {
        label: "Custom stopping strings",
        key: "customStoppingStrings",
        keywords: ["stop", "stopping", "sequence", "generation"],
        teach: {
          summary:
            "One per line. Generation stops as soon as the model emits any of these strings. They apply with every preset, on top of the active preset's own stop list.",
          affects: ["every generation, on every connection and preset"],
        },
      },
      ["temp-chat-ttl"]: {
        label: "Delete temp chats after (hours)",
        key: "tempChatTtlHours",
        keywords: ["temporary", "temp", "ttl", "expire", "delete", "retention"],
        teach: {
          summary:
            "A temporary chat is deleted this many hours after it was created. Messages and all, whether or not you were still using it. Expired rooms are swept when you open Home.",
          affects: ["temporary chats only: ordinary chats are never swept"],
        },
      },
      ["offer-choices"]: {
        label: "Offer choices by default",
        key: "offerChoices",
        keywords: ["choices", "options", "cyoa", "branching", "interactive"],
        teach: {
          summary:
            "Chats you host ask the model to end replies with a few numbered options; clicking one puts it in your composer to edit before you send. A chat whose own This chat tab sets it keeps that; every other chat you host, old or new, follows this.",
          affects: ["every chat you host that has not set its own"],
        },
      },
      ["reactions"]: {
        label: "Reactions by default",
        key: "reactionsEnabled",
        keywords: ["reactions", "emoji"],
        teach: {
          summary:
            "Chats you host let members react to messages with emoji. A chat whose own This chat tab sets it keeps that; every other chat you host, old or new, follows this.",
          affects: ["every chat you host that has not set its own"],
        },
      },
      ["character-reactions"]: {
        label: "Characters can react by default",
        key: "charactersCanReact",
        keywords: ["reactions", "emoji", "character"],
        teach: {
          summary:
            "Chats you host let the model drop an emoji reaction from a present character while it replies. Off by default: turning it on is the opt-in. A chat whose own This chat tab sets it keeps that; every other chat you host, old or new, follows this.",
          affects: ["every chat you host that has not set its own"],
        },
      },
      [RUN_CARD_SCRIPTS_CONFIG_SETTING]: {
        label: "Run scripts in cards and styled replies",
        key: "runCardScripts",
        keywords: ["interactive", "card", "script", "reply", "privacy", "ip"],
        teach: {
          summary:
            "Interactive cards and styled replies can run their own scripts in your browser, sandboxed away from your account. A script can still reveal your IP address to whoever wrote it. Off shows every card and styled reply without its scripts, in every chat, including rooms other people host. If your settings cannot be read, scripts stay off.",
          affects: ["every interactive card and styled reply you view, on this account"],
        },
      },
    },
  },
  ["streaming"]: {
    label: "Streaming",
    settingsSection: "chat",
    keywords: ["stream", "reveal", "typing"],
    teach: {
      summary: "How replies appear while they stream: scroll behavior, smooth reveal pacing and whether reasoning traces auto-collapse.",
      affects: ["the streaming experience in every chat, on this account"],
    },
    settings: {
      ["stream-follow"]: {
        label: "While a reply streams",
        key: "streamScrollMode",
        keywords: ["follow", "pin", "scroll", "anchor"],
        teach: {
          summary:
            "Follow keeps the newest text in view. Pin scrolls your just-sent message to the top and holds it there while the reply grows below (ChatGPT-style).",
          affects: ["the transcript's scroll behavior while a reply streams"],
        },
      },
      ["smooth-stream"]: {
        label: "Smooth reveal speed",
        key: "smoothStreamCps",
        keywords: ["smooth", "reveal", "pace", "fade", "typing", "speed", "cps", "rate", "characters"],
        teach: {
          summary:
            "Reveals replies at a steady pace, at least this many characters per second, instead of raw network chunks. The reveal speeds up automatically when the model gets ahead. 0 turns smoothing off.",
          affects: ["how streaming text paints: never what arrives"],
        },
      },
      ["reasoning-auto-collapse"]: {
        label: "Auto-collapse reasoning",
        key: "reasoningAutoCollapse",
        keywords: ["reasoning", "thinking", "collapse", "trace"],
        teach: {
          summary:
            "Folds a reasoning-capable model's thinking trace to a 'Thought for Ns' summary the moment its answer starts. Off keeps the trace open until you close it.",
          affects: ["reasoning-capable models' messages"],
        },
      },
    },
  },
  ["memory"]: {
    label: "Memory",
    keywords: ["memory", "remember", "recall", "long", "digest", "history", "summary", "utility"],
    teach: {
      summary:
        "One switch for your account: memory for every chat you host, off until you turn it on. It needs a Utility model, and while none is set its summaries wait.",
      affects: ["recall of earlier events in long chats you host", "extra summary calls on your Utility model"],
    },
  },
  ["attachments"]: {
    label: "Attachments",
    settingsSection: "chat",
    keywords: ["image", "video", "GIF", "detail", "resolution", "quality"],
    teach: {
      summary: "Choose the fidelity of attachments sent to models in rooms you host.",
      affects: ["model input in rooms you host; never stored originals"],
    },
    settings: {
      ["attachment-quality"]: {
        label: "Attachment quality",
        key: "attachmentQuality",
        keywords: ["vision", "cost", "context", "image", "video", "GIF"],
        teach: {
          summary:
            "Lower image detail or video resolution can reduce vision-token cost and context use, but loses fine detail. Auto lets the model choose image detail; unsupported connections receive no detail hint. Videos fit within the selected resolution without enlargement. Animated GIFs use video quality; static GIFs remain images. Stored originals are unchanged.",
          affects: ["outbound attachment fidelity in rooms you host", "vision-token cost and context use, depending on the model"],
        },
      },
    },
  },
  ["world-info"]: {
    label: "World info",
    settingsSection: "worldInfo",
    keywords: ["world", "info", "lore", "scan", "depth", "budget", "tokens", "entries"],
    teach: {
      summary:
        "How far back world-info keywords are matched, and how many tokens of matched entries one turn may carry. A token budget of 0 means no limit. In a shared room, the host's values apply.",
      affects: ["how much lore the model receives in the chats you host"],
    },
    settings: {
      ["scan-depth"]: {
        label: "Scan depth",
        key: "scanDepth",
        keywords: ["scan", "depth", "recent messages", "keywords"],
        teach: {
          summary: "How many recent messages world-info keywords are matched against. Higher catches older mentions; lower keeps the scan tight.",
          affects: ["which world-info entries match in the chats you host"],
          related: [{ group: "chat-behavior", sub: "world-info", setting: "token-budget" }],
        },
      },
      ["token-budget"]: {
        label: "Token budget",
        key: "tokenBudget",
        keywords: ["budget", "tokens", "limit", "entries"],
        teach: {
          summary:
            "The most tokens of matched world-info entries injected into a turn. Lower-priority entries are dropped first; entries set to Always include are never dropped. 0 means no limit.",
          affects: ["how much lore the model receives in the chats you host"],
          related: [{ group: "chat-behavior", sub: "world-info", setting: "scan-depth" }],
        },
      },
    },
  },
  ["databank"]: {
    label: "Document retrieval",
    keywords: ["databank", "documents", "retrieval", "rag", "chunks", "rerank", "knowledge"],
    teach: {
      summary: "Per-chat document retrieval: attach files the model pulls from during a conversation, with chunking and reranking for relevant context.",
      affects: ["which documents the model can reference in this chat"],
    },
  },
  ["prose"]: {
    label: "Model-facing prose",
    navLabel: "Prose",
    keywords: [
      "prose",
      "prompt",
      "instruction",
      "wording",
      "summarizer",
      "digest",
      "memory",
      "arbiter",
      "injection",
      "background",
      "distill",
      "image",
      "imagine",
      "caption",
      "portrait",
      "picture",
    ],
    teach: {
      summary:
        "Your overrides for the model-facing instructions the system sends: summarizer wording, memory digest phrasing, arbiter prompts, injection background and the image-prompt instructions /imagine sends. An empty field uses the shipped default.",
      affects: ["what the model reads as system instructions, on this account"],
    },
  },
} as const satisfies CatalogGroup;
