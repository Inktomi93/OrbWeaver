import type { CatalogGroup } from "./types.ts";

export const BUDDY_CATALOG = {
  meet: {
    label: "Meet your familiar",
    keywords: ["buddy", "hatch", "optional", "helper", "plugins"],
    teach: {
      summary:
        "Your familiar is an optional helper that lives in the Den. It needs a connection whose model can call tools. Nothing about it runs until you hatch it, and you can turn it off at any time.",
      affects: [
        "builds plugins, and installs only the ones you approve",
        "explains your settings and drafts changes that apply only when you confirm them",
        "remembers a fact about you only when you agree to it",
        "spends only inside the workspace limit you set",
      ],
    },
  },
  power: {
    label: "On or off",
    keywords: ["buddy", "familiar", "off", "on", "disable", "pause"],
    teach: {
      summary: "Turn your familiar off to stop everything it does. Its sessions, memories and permissions are kept for when you turn it back on.",
      affects: ["every build, chat and line your familiar would run"],
    },
  },
  personality: {
    label: "Personality",
    keywords: ["buddy", "familiar", "personality", "soul", "temperament"],
    teach: {
      summary: "The line your familiar speaks by, written at the hatch. Only you see it.",
      affects: ["how your familiar sounds in its lines and its chat"],
    },
  },
  context: {
    label: "Context size",
    keywords: ["buddy", "familiar", "context", "tokens", "window", "compact"],
    teach: {
      summary: "How much of a session your familiar sends its model. Past it, the session compacts.",
      affects: ["what each build and message costs", "how much your familiar recalls within a session"],
    },
  },
  grants: {
    label: "What your familiar may do",
    keywords: ["buddy", "familiar", "grants", "permissions", "allow", "actions"],
    teach: {
      summary: "The actions your familiar may take. A plugin, a rule or a settings change it makes still waits for your approval.",
      affects: ["which tools your familiar can use in a build or a chat"],
    },
  },
  memory: {
    label: "Memory",
    keywords: ["buddy", "familiar", "memory", "remember", "facts"],
    teach: {
      summary: "Whether your familiar draws facts about you from finished sessions. A new fact waits for you to keep it; the facts live in the Den.",
      affects: ["what your familiar recalls about you across sessions"],
    },
  },
  model: {
    label: "Model settings",
    settingsSection: "buddy",
    keywords: ["buddy", "familiar", "model", "preset", "sampling", "temperature", "tokens", "output"],
    teach: {
      summary:
        "The preset your familiar's turns take their generation settings from, resolved the same way a chat turn resolves one. A preset lends only its sampling and output length, never its prompts.",
      affects: [
        "how each build step and chat reply is sampled and how long one reply may be",
        "never the session's context size, which the Context size row sets",
      ],
    },
    settings: {
      preset: {
        label: "Preset",
        key: "preset",
        keywords: ["familiar", "preset", "sampling", "temperature", "top-p", "output", "build", "chat"],
        teach: {
          summary:
            "Which preset your familiar's turns run at. One preset for both keeps its builds and its chat sampled the same way; left on its own, its turns use the loop's own defaults.",
          affects: ["the sampling and output length of every build step and chat reply", "never the preset's prompts or the session's context size"],
        },
      },
    },
  },
  remove: {
    label: "Delete your familiar",
    keywords: ["buddy", "familiar", "delete", "remove", "reset"],
    teach: {
      summary: "Deleting your familiar removes it, its sessions and its memories. Plugins you installed from it stay installed.",
      affects: ["everything of your familiar, for good"],
    },
  },
  den: {
    label: "Den",
    settingsSection: "buddy",
    keywords: ["buddy", "familiar", "den", "room", "decor"],
    teach: {
      summary: "How your familiar's Den looks. Each room is furnished for one of its stats.",
      affects: ["the room drawn behind your familiar in the Den"],
    },
    settings: {
      room: {
        label: "Room",
        key: "denRoom",
        keywords: ["familiar", "den", "room", "library", "stage", "garden", "playroom", "studio", "hearth"],
        teach: {
          summary: "The room your familiar lives in. Left on its own, the Den follows your familiar's strongest stat and moves when that stat changes.",
          affects: ["only how the Den looks, never what your familiar can do"],
        },
      },
    },
  },
  reactions: {
    label: "Reactions",
    settingsSection: "buddy",
    keywords: ["buddy", "familiar", "reactions", "lines", "bubble", "quiet", "mute"],
    teach: {
      summary: "What your familiar says when something happens, like a build finishing or a treat. Its last lines stay in the Den.",
      affects: ["the line in your familiar's speech bubble and its line history"],
    },
    settings: {
      "reactions-on": {
        label: "Say something when things happen",
        key: "reactions",
        keywords: ["familiar", "reactions", "lines", "bubble", "quiet", "mute"],
        teach: {
          summary: "Whether your familiar says a short line when something happens. Off keeps it quiet; its mood and growth still follow what you do together.",
          affects: ["only what your familiar says, never what it can do", "a line its own model writes when a build ends, which its connection charges"],
        },
      },
    },
  },
  sleep: {
    label: "Sleep",
    settingsSection: "buddy",
    keywords: ["buddy", "sleep", "idle", "inactive", "wake"],
    teach: {
      summary: "When your familiar goes to sleep. A sleeping familiar holds no worker and runs no background job, and it wakes on your next message.",
      affects: ["how long your familiar stays loaded while you are away, on this account"],
    },
    settings: {
      "idle-minutes": {
        label: "Sleep after being idle",
        key: "idleMinutes",
        keywords: ["buddy", "sleep", "idle", "minutes", "never", "timer"],
        teach: {
          summary:
            "How long your familiar can sit idle before it goes to sleep, or whether it sleeps on its own at all. The server's inactivity ceiling still applies: past it the familiar sleeps whatever this says.",
          affects: ["when your familiar unloads its worker and stops background work", "never a build that is already running as a job"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
