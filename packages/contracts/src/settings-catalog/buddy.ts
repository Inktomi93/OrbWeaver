import type { CatalogGroup } from "./types.ts";

export const BUDDY_CATALOG = {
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
            "How many minutes, from 1 to 1440, your buddy can sit idle before it goes to sleep. The default is 60. Never lets it run as long as you want. The server's inactivity ceiling still applies: past it the buddy sleeps whatever this says.",
          affects: ["when your buddy unloads its worker and stops background work", "never a build that is already running as a job"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
