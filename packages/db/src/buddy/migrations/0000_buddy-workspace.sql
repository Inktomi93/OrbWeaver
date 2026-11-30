CREATE TABLE `buddy_blobs` (
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`hash` text NOT NULL,
	`bytes` blob NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_user_id`, `hash`)
);
--> statement-breakpoint
CREATE TABLE `buddy_branches` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`name` text NOT NULL,
	`head_snapshot_id` text NOT NULL,
	`installed_snapshot_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`head_snapshot_id`) REFERENCES `buddy_snapshots`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`installed_snapshot_id`) REFERENCES `buddy_snapshots`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `buddy_branches_owner_name_unique` ON `buddy_branches` (`owner_user_id`,`name`);--> statement-breakpoint
CREATE TABLE `buddy_build_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`command` text NOT NULL,
	`stdout` blob NOT NULL,
	`stderr` blob NOT NULL,
	`exit_code` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `buddy_branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `buddy_build_logs_owner_idx` ON `buddy_build_logs` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `buddy_build_logs_branch_idx` ON `buddy_build_logs` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `buddy_builds` (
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
	CONSTRAINT "buddy_builds_outcome_check" CHECK(outcome is null or outcome in ('replied', 'step-limit', 'capped', 'failed-checks', 'provider-failed', 'failed', 'cancelled')),
	CONSTRAINT "buddy_builds_ended_check" CHECK(("buddy_builds"."outcome" is null) = ("buddy_builds"."ended_at" is null))
);
--> statement-breakpoint
CREATE INDEX `buddy_builds_owner_idx` ON `buddy_builds` (`owner_user_id`,`branch_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `buddy_builds_branch_ordinal_unique` ON `buddy_builds` (`branch_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `buddy_chat_entries` (
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`seq` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_user_id`, `seq`)
);
--> statement-breakpoint
CREATE TABLE `buddy_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "buddy_drafts_kind_check" CHECK(kind in ('rule', 'settings', 'connection', 'instanceSettings'))
);
--> statement-breakpoint
CREATE INDEX `buddy_drafts_owner_idx` ON `buddy_drafts` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `buddy_loop_entries` (
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`seq` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`branch_id`, `seq`),
	FOREIGN KEY (`branch_id`) REFERENCES `buddy_branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `buddy_loop_entries_owner_idx` ON `buddy_loop_entries` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `buddy_memories` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`use_count` integer DEFAULT 0 NOT NULL,
	`last_used_at` integer NOT NULL,
	`kept_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "buddy_memories_kind_check" CHECK(kind in ('user', 'preference', 'decision', 'project')),
	CONSTRAINT "buddy_memories_use_count_check" CHECK("buddy_memories"."use_count" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `buddy_memories_owner_fact_unique` ON `buddy_memories` (`owner_user_id`,`kind`,`text`);--> statement-breakpoint
CREATE TABLE `buddy_memory_calls` (
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`through_seq` integer NOT NULL,
	`tokens` integer NOT NULL,
	`cost_usd` real NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`branch_id`, `through_seq`),
	FOREIGN KEY (`branch_id`) REFERENCES `buddy_branches`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_memory_calls_through_check" CHECK("buddy_memory_calls"."through_seq" >= 0),
	CONSTRAINT "buddy_memory_calls_spend_check" CHECK("buddy_memory_calls"."tokens" >= 0 and "buddy_memory_calls"."cost_usd" >= 0)
);
--> statement-breakpoint
CREATE INDEX `buddy_memory_calls_owner_idx` ON `buddy_memory_calls` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `buddy_session_limits` (
	`branch_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`token_limit` integer,
	`usd_limit` real,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `buddy_branches`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_session_limits_token_limit_check" CHECK("buddy_session_limits"."token_limit" is null or "buddy_session_limits"."token_limit" > 0),
	CONSTRAINT "buddy_session_limits_usd_limit_check" CHECK("buddy_session_limits"."usd_limit" is null or "buddy_session_limits"."usd_limit" > 0),
	CONSTRAINT "buddy_session_limits_set_check" CHECK("buddy_session_limits"."token_limit" is not null or "buddy_session_limits"."usd_limit" is not null)
);
--> statement-breakpoint
CREATE INDEX `buddy_session_limits_owner_idx` ON `buddy_session_limits` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `buddy_snapshot_files` (
	`snapshot_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`path` text NOT NULL,
	`blob_hash` text NOT NULL,
	PRIMARY KEY(`snapshot_id`, `path`),
	FOREIGN KEY (`snapshot_id`) REFERENCES `buddy_snapshots`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_user_id`,`blob_hash`) REFERENCES `buddy_blobs`(`owner_user_id`,`hash`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `buddy_snapshot_files_blob_idx` ON `buddy_snapshot_files` (`owner_user_id`,`blob_hash`);--> statement-breakpoint
CREATE TABLE `buddy_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`agent_user_id` text NOT NULL,
	`parent_id` text,
	`merge_parent_id` text,
	`message` text NOT NULL,
	`kind` text DEFAULT 'build' NOT NULL,
	`author_user_id` text NOT NULL,
	`source_plugin_id` text,
	`source_version` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `buddy_snapshots`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`merge_parent_id`) REFERENCES `buddy_snapshots`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "buddy_snapshots_kind_check" CHECK(kind in ('start', 'fork', 'import', 'build', 'run', 'apply', 'discard', 'merge', 'restore'))
);
--> statement-breakpoint
CREATE INDEX `buddy_snapshots_owner_idx` ON `buddy_snapshots` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `buddy_snapshots_parent_idx` ON `buddy_snapshots` (`parent_id`);--> statement-breakpoint
CREATE INDEX `buddy_snapshots_merge_parent_idx` ON `buddy_snapshots` (`merge_parent_id`);