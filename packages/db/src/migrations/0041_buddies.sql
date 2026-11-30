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
	CONSTRAINT "buddies_pet_pack_check" CHECK(pet_pack in ('cozy-pixel-animals', 'pulsarcp-fantasy-creatures', 'own')),
	CONSTRAINT "buddies_pet_shape_check" CHECK(("buddies"."pet_pack" = 'own') = ("buddies"."pet_creature" is null) and ("buddies"."pet_creature" is not null or "buddies"."pet_variant" is null)),
	CONSTRAINT "buddies_name_check" CHECK(length(name) <= 40),
	CONSTRAINT "buddies_stats_check" CHECK(lore between 0 and 100 and wit between 0 and 100 and warmth between 0 and 100 and mischief between 0 and 100 and focus between 0 and 100),
	CONSTRAINT "buddies_bond_xp_check" CHECK("buddies"."bond_xp" >= 0)
);
--> statement-breakpoint
CREATE INDEX `buddies_pet_sheet_asset_idx` ON `buddies` (`pet_sheet_asset_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_user_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`seq` integer NOT NULL,
	`read_at` integer,
	`dismissed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notifications_type_check" CHECK(type in ('invite', 'kicked', 'handoff-nominated', 'handoff-accepted', 'deferred-turn-dropped', 'automation-notice', 'plugin-disabled', 'plugins-awaiting-consent', 'buddy-proposal-waiting', 'buddy-build-landed', 'buddy-build-failed', 'buddy-cap-reached', 'buddy-needs-input'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at") SELECT "id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_recipient_seq_unique` ON `notifications` (`recipient_user_id`,`seq`);--> statement-breakpoint
CREATE TABLE `__new_user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`schema_version` integer DEFAULT 12 NOT NULL,
	`config` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_user_settings`("user_id", "schema_version", "config") SELECT "user_id", "schema_version", "config" FROM `user_settings`;--> statement-breakpoint
DROP TABLE `user_settings`;--> statement-breakpoint
ALTER TABLE `__new_user_settings` RENAME TO `user_settings`;