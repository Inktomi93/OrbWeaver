PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_buddy_builds` (
	`workload_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`start_seq` integer NOT NULL,
	`ordinal` integer NOT NULL,
	`preamble` text NOT NULL,
	`outcome` text,
	`ended_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `buddy_branches`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_builds_outcome_check" CHECK(outcome is null or outcome in ('replied', 'step-limit', 'capped', 'failed-checks', 'provider-failed', 'asked', 'failed', 'cancelled')),
	CONSTRAINT "buddy_builds_ended_check" CHECK(("__new_buddy_builds"."outcome" is null) = ("__new_buddy_builds"."ended_at" is null))
);
--> statement-breakpoint
INSERT INTO `__new_buddy_builds`("workload_id", "owner_user_id", "agent_user_id", "branch_id", "start_seq", "ordinal", "preamble", "outcome", "ended_at", "created_at") SELECT "workload_id", "owner_user_id", "agent_user_id", "branch_id", "start_seq", "ordinal", "preamble", "outcome", "ended_at", "created_at" FROM `buddy_builds`;--> statement-breakpoint
DROP TABLE `buddy_builds`;--> statement-breakpoint
ALTER TABLE `__new_buddy_builds` RENAME TO `buddy_builds`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `buddy_builds_owner_idx` ON `buddy_builds` (`owner_user_id`,`branch_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `buddy_builds_branch_ordinal_unique` ON `buddy_builds` (`branch_id`,`ordinal`);