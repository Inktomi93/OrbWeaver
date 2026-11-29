import type { CatalogGroup } from "./types.ts";

export const ABOUT_CATALOG = {
  ["version"]: {
    label: "About this install",
    navLabel: "Version",
    keywords: ["about", "version", "build", "commit", "sha", "release", "bug report"],
    teach: {
      summary: "Which Orbweaver this install runs: the release number and the exact commit it was built from. Copy the version line into any bug report.",
      affects: ["nothing; this section only reports"],
    },
  },
  ["updates"]: {
    label: "Updates",
    keywords: ["update", "upgrade", "github", "newer", "latest"],
    teach: {
      summary: "Asks GitHub whether a newer release or commit exists. It runs only when you press the button.",
      affects: ["nothing; the check reads GitHub and changes no setting"],
    },
  },
} as const satisfies CatalogGroup;
