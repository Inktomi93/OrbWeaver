import type { CatalogGroup } from "./types.ts";

export const BUDDY_CATALOG = {
  meet: {
    label: "Meet your buddy",
    keywords: ["buddy", "hatch", "optional", "helper", "plugins"],
    teach: {
      summary:
        "Your buddy is an optional helper that lives in the Den. It needs a connection whose model can call tools. Nothing about it runs until you hatch it, and you can turn it off at any time.",
      affects: [
        "builds plugins, and installs only the ones you approve",
        "explains your settings and drafts changes that apply only when you confirm them",
        "remembers a fact about you only when you agree to it",
        "spends only inside the workspace limit you set",
      ],
    },
  },
  den: {
    label: "Den",
    keywords: ["buddy", "familiar", "den", "room", "decor"],
    teach: {
      summary: "How your familiar's Den looks. Each room is furnished for one of its stats.",
      affects: ["the room drawn behind your familiar in the Den"],
    },
    settings: {
      room: {
        label: "Room",
        key: "buddy.denRoom",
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
    keywords: ["buddy", "familiar", "reactions", "lines", "bubble", "quiet", "mute"],
    teach: {
      summary: "What your familiar says when something happens, like a build finishing or a treat. Its last lines stay in the Den.",
      affects: ["the line in your familiar's speech bubble and its line history"],
    },
    settings: {
      "reactions-on": {
        label: "Say something when things happen",
        key: "buddy.reactions",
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
    keywords: ["buddy", "sleep", "idle", "inactive", "wake"],
    teach: {
      summary: "When your buddy goes to sleep. A sleeping buddy holds no worker and runs no background job, and it wakes on your next message.",
      affects: ["how long your buddy stays loaded while you are away, on this account"],
    },
    settings: {
      "idle-minutes": {
        label: "Sleep after being idle",
        key: "buddy.idleMinutes",
        keywords: ["buddy", "sleep", "idle", "minutes", "never", "timer"],
        teach: {
          summary:
            "How long your buddy can sit idle before it goes to sleep, or whether it sleeps on its own at all. The server's inactivity ceiling still applies: past it the buddy sleeps whatever this says.",
          affects: ["when your buddy unloads its worker and stops background work", "never a build that is already running as a job"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
