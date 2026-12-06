PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_character_stats` (
	`id` text PRIMARY KEY NOT NULL,
	`character_id` text NOT NULL,
	`chats` integer DEFAULT 0 NOT NULL,
	`user_turns` integer DEFAULT 0 NOT NULL,
	`assistant_turns` integer DEFAULT 0 NOT NULL,
	`system_turns` integer DEFAULT 0 NOT NULL,
	`swipes` integer DEFAULT 0 NOT NULL,
	`user_words` integer DEFAULT 0 NOT NULL,
	`assistant_words` integer DEFAULT 0 NOT NULL,
	`swipe_words` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`tokens_in_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_in_estimated_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_estimated_samples` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`cost_samples` integer DEFAULT 0 NOT NULL,
	`notional_cost_samples` integer DEFAULT 0 NOT NULL,
	`estimated_cost_usd` real,
	`gen_time_ms` integer DEFAULT 0 NOT NULL,
	`gen_samples` integer DEFAULT 0 NOT NULL,
	`reasoning_generations` integer DEFAULT 0 NOT NULL,
	`reasoning_ms` integer DEFAULT 0 NOT NULL,
	`active_idx_sum` integer DEFAULT 0 NOT NULL,
	`variant_messages` integer DEFAULT 0 NOT NULL,
	`forked_chats` integer DEFAULT 0 NOT NULL,
	`content_chars` integer DEFAULT 0 NOT NULL,
	`first_chat_at` integer,
	`last_activity_at` integer,
	`computed_at` integer NOT NULL,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_character_stats`("id", "character_id", "chats", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "swipe_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "active_idx_sum", "variant_messages", "forked_chats", "content_chars", "first_chat_at", "last_activity_at", "computed_at") SELECT "id", "character_id", "chats", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "swipe_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "active_idx_sum", "variant_messages", "forked_chats", "content_chars", "first_chat_at", "last_activity_at", "computed_at" FROM `character_stats`;--> statement-breakpoint
DROP TABLE `character_stats`;--> statement-breakpoint
ALTER TABLE `__new_character_stats` RENAME TO `character_stats`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `character_stats_character_unique` ON `character_stats` (`character_id`);--> statement-breakpoint
CREATE TABLE `__new_daily_stats` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`bucket_start` integer NOT NULL,
	`chats_created` integer DEFAULT 0 NOT NULL,
	`user_turns` integer DEFAULT 0 NOT NULL,
	`assistant_turns` integer DEFAULT 0 NOT NULL,
	`system_turns` integer DEFAULT 0 NOT NULL,
	`swipes` integer DEFAULT 0 NOT NULL,
	`user_words` integer DEFAULT 0 NOT NULL,
	`assistant_words` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`tokens_in_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_in_estimated_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_estimated_samples` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`cost_samples` integer DEFAULT 0 NOT NULL,
	`notional_cost_samples` integer DEFAULT 0 NOT NULL,
	`estimated_cost_usd` real,
	`gen_time_ms` integer DEFAULT 0 NOT NULL,
	`message_dates_approx` integer DEFAULT false NOT NULL,
	`computed_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_daily_stats`("id", "owner_id", "bucket_start", "chats_created", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "message_dates_approx", "computed_at") SELECT "id", "owner_id", "bucket_start", "chats_created", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "message_dates_approx", "computed_at" FROM `daily_stats`;--> statement-breakpoint
DROP TABLE `daily_stats`;--> statement-breakpoint
ALTER TABLE `__new_daily_stats` RENAME TO `daily_stats`;--> statement-breakpoint
CREATE UNIQUE INDEX `daily_stats_owner_bucket_unique` ON `daily_stats` (`owner_id`,`bucket_start`);--> statement-breakpoint
CREATE TABLE `__new_model_stats` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`model` text NOT NULL,
	`provider` text DEFAULT '(unknown)' NOT NULL,
	`generations` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`tokens_in_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_in_estimated_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_estimated_samples` integer DEFAULT 0 NOT NULL,
	`gen_time_ms` integer DEFAULT 0 NOT NULL,
	`gen_samples` integer DEFAULT 0 NOT NULL,
	`reasoning_generations` integer DEFAULT 0 NOT NULL,
	`reasoning_ms` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`cost_samples` integer DEFAULT 0 NOT NULL,
	`notional_cost_samples` integer DEFAULT 0 NOT NULL,
	`estimated_cost_usd` real,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`computed_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_model_stats`("id", "owner_id", "model", "provider", "generations", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "cache_read_tokens", "cache_write_tokens", "computed_at") SELECT "id", "owner_id", "model", "provider", "generations", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "cache_read_tokens", "cache_write_tokens", "computed_at" FROM `model_stats`;--> statement-breakpoint
DROP TABLE `model_stats`;--> statement-breakpoint
ALTER TABLE `__new_model_stats` RENAME TO `model_stats`;--> statement-breakpoint
CREATE UNIQUE INDEX `model_stats_owner_model_provider_unique` ON `model_stats` (`owner_id`,`model`,`provider`);--> statement-breakpoint
CREATE TABLE `__new_owner_stats` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`characters` integer DEFAULT 0 NOT NULL,
	`chats` integer DEFAULT 0 NOT NULL,
	`user_turns` integer DEFAULT 0 NOT NULL,
	`assistant_turns` integer DEFAULT 0 NOT NULL,
	`system_turns` integer DEFAULT 0 NOT NULL,
	`swipes` integer DEFAULT 0 NOT NULL,
	`user_words` integer DEFAULT 0 NOT NULL,
	`assistant_words` integer DEFAULT 0 NOT NULL,
	`swipe_words` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`tokens_in_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_in_estimated_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_measured_samples` integer DEFAULT 0 NOT NULL,
	`tokens_out_estimated_samples` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`cost_samples` integer DEFAULT 0 NOT NULL,
	`notional_cost_samples` integer DEFAULT 0 NOT NULL,
	`estimated_cost_usd` real,
	`gen_time_ms` integer DEFAULT 0 NOT NULL,
	`gen_samples` integer DEFAULT 0 NOT NULL,
	`reasoning_generations` integer DEFAULT 0 NOT NULL,
	`reasoning_ms` integer DEFAULT 0 NOT NULL,
	`active_idx_sum` integer DEFAULT 0 NOT NULL,
	`variant_messages` integer DEFAULT 0 NOT NULL,
	`forked_chats` integer DEFAULT 0 NOT NULL,
	`content_chars` integer DEFAULT 0 NOT NULL,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`max_context_tokens` integer,
	`first_chat_at` integer,
	`last_activity_at` integer,
	`computed_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_owner_stats`("owner_id", "characters", "chats", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "swipe_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "active_idx_sum", "variant_messages", "forked_chats", "content_chars", "cache_read_tokens", "cache_write_tokens", "max_context_tokens", "first_chat_at", "last_activity_at", "computed_at") SELECT "owner_id", "characters", "chats", "user_turns", "assistant_turns", "system_turns", "swipes", "user_words", "assistant_words", "swipe_words", "tokens_in", "tokens_out", "tokens_in_measured_samples", "tokens_in_estimated_samples", "tokens_out_measured_samples", "tokens_out_estimated_samples", "cost_usd", "cost_samples", "notional_cost_samples", "estimated_cost_usd", "gen_time_ms", "gen_samples", "reasoning_generations", "reasoning_ms", "active_idx_sum", "variant_messages", "forked_chats", "content_chars", "cache_read_tokens", "cache_write_tokens", "max_context_tokens", "first_chat_at", "last_activity_at", "computed_at" FROM `owner_stats`;--> statement-breakpoint
DROP TABLE `owner_stats`;--> statement-breakpoint
ALTER TABLE `__new_owner_stats` RENAME TO `owner_stats`;--> statement-breakpoint
-- 0049 stamped 0 on every pre-existing row, which reads as a measured zero share; the share of those rows is unknown until a Recompute rebuilds them from canon.
UPDATE `character_stats` SET `estimated_cost_usd` = NULL;--> statement-breakpoint
UPDATE `daily_stats` SET `estimated_cost_usd` = NULL;--> statement-breakpoint
UPDATE `model_stats` SET `estimated_cost_usd` = NULL;--> statement-breakpoint
UPDATE `owner_stats` SET `estimated_cost_usd` = NULL;
