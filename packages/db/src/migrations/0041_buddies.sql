CREATE TABLE `buddies` (
	`agent_user_id` text PRIMARY KEY NOT NULL,
	`name` text,
	`temperament` text NOT NULL,
	`pet_pack` text NOT NULL,
	`pet_creature` text,
	`pet_variant` text,
	`pet_sheet_asset_id` text,
	`lore` integer NOT NULL,
	`wit` integer NOT NULL,
	`warmth` integer NOT NULL,
	`mischief` integer NOT NULL,
	`focus` integer NOT NULL,
	`bond_xp` integer DEFAULT 0 NOT NULL,
	`mood` text DEFAULT 'content' NOT NULL,
	`mood_at` integer,
	`last_seen_at` integer,
	`memory_on` integer DEFAULT false NOT NULL,
	`hatched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pet_sheet_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "buddies_temperament_check" CHECK(temperament in ('steady', 'curious', 'warm', 'playful', 'studious')),
	CONSTRAINT "buddies_mood_check" CHECK(mood in ('content', 'working', 'curious', 'excited', 'playful', 'proud', 'queasy', 'grumpy', 'anxious')),
	CONSTRAINT "buddies_pet_pack_check" CHECK(pet_pack in ('pulsarcp-fantasy-creatures', 'own')),
	CONSTRAINT "buddies_pet_shape_check" CHECK(("buddies"."pet_pack" = 'own') = ("buddies"."pet_creature" is null) and ("buddies"."pet_creature" is null) = ("buddies"."pet_variant" is null)),
	CONSTRAINT "buddies_name_check" CHECK(length(name) <= 40),
	CONSTRAINT "buddies_stats_check" CHECK(lore between 0 and 100 and wit between 0 and 100 and warmth between 0 and 100 and mischief between 0 and 100 and focus between 0 and 100),
	CONSTRAINT "buddies_bond_xp_check" CHECK("buddies"."bond_xp" >= 0)
);
--> statement-breakpoint
CREATE INDEX `buddies_pet_sheet_asset_idx` ON `buddies` (`pet_sheet_asset_id`);--> statement-breakpoint
CREATE TABLE `buddy_project_limits` (
	`owner_id` text NOT NULL,
	`plugin_slug` text NOT NULL,
	`token_limit` integer,
	`usd_limit` real,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_id`, `plugin_slug`),
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_project_limits_token_limit_check" CHECK("buddy_project_limits"."token_limit" is null or "buddy_project_limits"."token_limit" > 0),
	CONSTRAINT "buddy_project_limits_usd_limit_check" CHECK("buddy_project_limits"."usd_limit" is null or "buddy_project_limits"."usd_limit" > 0),
	CONSTRAINT "buddy_project_limits_set_check" CHECK("buddy_project_limits"."token_limit" is not null or "buddy_project_limits"."usd_limit" is not null)
);
