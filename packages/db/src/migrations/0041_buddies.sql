CREATE TABLE `buddies` (
	`agent_user_id` text PRIMARY KEY NOT NULL,
	`name` text,
	`personality` text,
	`temperament` text NOT NULL,
	`pet_pack` text NOT NULL,
	`pet_creature` text,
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
	CONSTRAINT "buddies_pet_pack_check" CHECK(pet_pack in ('cozy-pixel-animals', 'own')),
	CONSTRAINT "buddies_pet_shape_check" CHECK(("buddies"."pet_pack" = 'own') = ("buddies"."pet_creature" is null)),
	CONSTRAINT "buddies_name_check" CHECK(length(name) <= 40),
	CONSTRAINT "buddies_stats_check" CHECK(lore between 0 and 100 and wit between 0 and 100 and warmth between 0 and 100 and mischief between 0 and 100 and focus between 0 and 100),
	CONSTRAINT "buddies_bond_xp_check" CHECK("buddies"."bond_xp" >= 0)
);
--> statement-breakpoint
CREATE INDEX `buddies_pet_sheet_asset_idx` ON `buddies` (`pet_sheet_asset_id`);--> statement-breakpoint
CREATE TABLE `buddy_drawn_sheets` (
	`owner_user_id` text NOT NULL,
	`sheet_asset_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_user_id`, `sheet_asset_id`),
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sheet_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `buddy_drawn_sheets_sheet_asset_idx` ON `buddy_drawn_sheets` (`sheet_asset_id`);--> statement-breakpoint
CREATE TABLE `buddy_hatch_rows` (
	`owner_user_id` text NOT NULL,
	`row` text NOT NULL,
	`sheet_asset_id` text,
	`mirrored` integer NOT NULL,
	`drawn_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_user_id`, `row`),
	FOREIGN KEY (`owner_user_id`) REFERENCES `buddy_hatch_runs`(`owner_user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sheet_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_hatch_rows_row_check" CHECK(row in ('idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review')),
	CONSTRAINT "buddy_hatch_rows_shape_check" CHECK("buddy_hatch_rows"."mirrored" = ("buddy_hatch_rows"."sheet_asset_id" is null))
);
--> statement-breakpoint
CREATE INDEX `buddy_hatch_rows_sheet_asset_idx` ON `buddy_hatch_rows` (`sheet_asset_id`);--> statement-breakpoint
CREATE TABLE `buddy_hatch_runs` (
	`owner_user_id` text PRIMARY KEY NOT NULL,
	`identity` text NOT NULL,
	`expression` text NOT NULL,
	`style` text NOT NULL,
	`view` text NOT NULL,
	`symmetric` integer NOT NULL,
	`canonical_asset_id` text,
	`canonical_approved_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`canonical_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "buddy_hatch_runs_identity_check" CHECK(length(identity) <= 400),
	CONSTRAINT "buddy_hatch_runs_expression_check" CHECK(length(expression) <= 400),
	CONSTRAINT "buddy_hatch_runs_style_check" CHECK(length(style) <= 400),
	CONSTRAINT "buddy_hatch_runs_view_check" CHECK(length(view) <= 400),
	CONSTRAINT "buddy_hatch_runs_approval_check" CHECK("buddy_hatch_runs"."canonical_approved_at" is null or "buddy_hatch_runs"."canonical_asset_id" is not null)
);
--> statement-breakpoint
CREATE INDEX `buddy_hatch_runs_canonical_asset_idx` ON `buddy_hatch_runs` (`canonical_asset_id`);--> statement-breakpoint
CREATE TABLE `buddy_reactions` (
	`agent_user_id` text NOT NULL,
	`event_key` text NOT NULL,
	`event` text NOT NULL,
	`line` text NOT NULL,
	`source` text NOT NULL,
	`at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`agent_user_id`, `event_key`),
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_reactions_event_check" CHECK(event in ('talk', 'fed', 'fed-favourite', 'played', 'build-started', 'landed', 'failed', 'limit-warning', 'capped', 'plugin-approved', 'memory-kept')),
	CONSTRAINT "buddy_reactions_source_check" CHECK(source in ('pool', 'model')),
	CONSTRAINT "buddy_reactions_line_check" CHECK(length(line) between 1 and 160)
);
--> statement-breakpoint
CREATE INDEX `buddy_reactions_agent_at_idx` ON `buddy_reactions` (`agent_user_id`,`at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_agent_grants` (
	`agent_user_id` text NOT NULL,
	`action` text NOT NULL,
	`granted_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`agent_user_id`, `action`),
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_grants_action_check" CHECK(action in ('workspace-write', 'build', 'test-run', 'propose', 'settings'))
);
--> statement-breakpoint
INSERT INTO `__new_agent_grants`("agent_user_id", "action", "granted_at") SELECT "agent_user_id", "action", "granted_at" FROM `agent_grants` WHERE "action" IN ('workspace-write', 'build', 'test-run', 'propose', 'settings');--> statement-breakpoint
DROP TABLE `agent_grants`;--> statement-breakpoint
ALTER TABLE `__new_agent_grants` RENAME TO `agent_grants`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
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
	CONSTRAINT "notifications_type_check" CHECK(type in ('invite', 'kicked', 'handoff-nominated', 'handoff-accepted', 'deferred-turn-dropped', 'automation-notice', 'plugin-disabled', 'plugins-awaiting-consent', 'buddy-proposal-waiting', 'buddy-build-landed', 'buddy-build-failed', 'buddy-cap-reached', 'buddy-needs-input', 'buddy-model-unreachable'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at") SELECT "id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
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
ALTER TABLE `__new_user_settings` RENAME TO `user_settings`;--> statement-breakpoint
ALTER TABLE `oidc_pending_signups` ADD `external_issuer` text;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY NOT NULL,
	`handle` text NOT NULL,
	`handle_key` text NOT NULL,
	`external_id` text,
	`external_issuer` text,
	`email` text,
	`role` text DEFAULT 'user' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`password_hash` text,
	`kind` text DEFAULT 'human' NOT NULL,
	`owner_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "users_role_check" CHECK(role in ('owner', 'admin', 'user')),
	CONSTRAINT "users_kind_check" CHECK(kind in ('human', 'agent')),
	CONSTRAINT "users_agent_shape" CHECK(kind <> 'agent' OR (role = 'user' AND password_hash IS NULL AND external_id IS NULL AND owner_user_id IS NOT NULL)),
	CONSTRAINT "users_external_issuer_shape" CHECK(external_issuer IS NULL OR external_id IS NOT NULL),
	CONSTRAINT "users_human_shape" CHECK(kind <> 'human' OR owner_user_id IS NULL)
);
--> statement-breakpoint
INSERT INTO `__new_users`("id", "handle", "handle_key", "external_id", "external_issuer", "email", "role", "enabled", "password_hash", "kind", "owner_user_id", "created_at") SELECT "id", "handle", "handle_key", "external_id", NULL, "email", "role", "enabled", "password_hash", "kind", "owner_user_id", "created_at" FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
CREATE UNIQUE INDEX `users_handle_unique` ON `users` (`handle`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_handle_key_unique` ON `users` (`handle_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_external_id_unique` ON `users` (`external_id`) WHERE "users"."external_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `users_single_owner_unique` ON `users` (`role`) WHERE "users"."role" = 'owner';--> statement-breakpoint
CREATE INDEX `users_owner_user_idx` ON `users` (`owner_user_id`);