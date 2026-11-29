import type { CatalogGroup } from "./types.ts";

export const WORKLOADS_CATALOG = {
  ["jobs"]: {
    label: "Runs",
    keywords: ["runs", "jobs", "workloads", "background", "queue", "tasks", "progress", "retry", "cancel"],
    teach: {
      summary: "Start, monitor, retry and cancel background jobs: embedding backfills, imports, theme analysis and duplicate detection.",
      affects: ["your own background job queue"],
    },
    settings: {
      ["run-workload"]: {
        label: "Run a job",
        keywords: ["start", "embed", "import", "backfill", "themes", "duplicates", "bulk"],
        teach: {
          summary: "Start a background job (embedding, import backfills, theme and duplicate analysis) and watch its progress, retry or cancel it here.",
          affects: ["your own background queue"],
        },
      },
    },
  },
  ["schedules"]: {
    label: "Schedules",
    keywords: ["schedule", "recurring", "cron", "cadence", "nightly", "daily", "weekly", "automatic", "edit", "bulk", "maintenance"],
    teach: {
      summary: "Recurring job cadences: set a job to run nightly, hourly or weekly instead of triggering it by hand each time.",
      affects: ["your recurring background jobs"],
    },
    settings: {
      ["create-schedule"]: {
        label: "Create a schedule",
        keywords: ["recurring", "cadence", "nightly", "hourly", "weekly", "monthly", "automatic", "edit", "bulk", "system-wide", "maintenance"],
        teach: { summary: "Run a job on a cadence (nightly, hourly, weekly) instead of by hand.", affects: ["your recurring background jobs"] },
      },
    },
  },
  ["tuning"]: {
    label: "Analysis tuning",
    keywords: ["tuning", "duplicates", "threshold", "themes", "clusters", "cooccurrence", "hub", "pairs", "analysis"],
    teach: {
      summary: "Thresholds for the corpus analysis jobs: duplicate detection sensitivity, theme-cluster granularity and co-occurrence pair limits.",
      affects: ["discovery analysis quality and compute cost when analysis jobs run"],
    },
  },
} as const satisfies CatalogGroup;
