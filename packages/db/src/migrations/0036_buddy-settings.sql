CREATE TABLE `buddy_settings` (
	`agent_user_id` text PRIMARY KEY NOT NULL,
	`context_tokens` integer NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_settings_context_tokens_check" CHECK("buddy_settings"."context_tokens" > 0)
);
