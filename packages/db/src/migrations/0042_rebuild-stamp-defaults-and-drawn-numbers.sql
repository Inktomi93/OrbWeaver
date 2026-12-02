PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_automation_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`creation_request_id` text,
	`chat_id` text,
	`name` text NOT NULL,
	`description` text,
	`enabled` integer DEFAULT false NOT NULL,
	`origin` text DEFAULT 'user' NOT NULL,
	`position` integer NOT NULL,
	`trigger_bus` text NOT NULL,
	`trigger_type` text NOT NULL,
	`predicate_cel` text,
	`rule_preset_id` text,
	`rule_preset_knobs` text,
	`actions` text NOT NULL,
	`match_automation_events` integer DEFAULT false NOT NULL,
	`suggest_on_refusal` integer DEFAULT true NOT NULL,
	`cooldown_seconds` integer DEFAULT 0 NOT NULL,
	`max_fires_per_hour` integer DEFAULT 30 NOT NULL,
	`time_zone` text,
	`consecutive_errors` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`last_fired_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "automation_rules_name_check" CHECK(length(name) <= 120),
	CONSTRAINT "automation_rules_rule_preset_check" CHECK((rule_preset_id IS NULL) = (rule_preset_knobs IS NULL)),
	CONSTRAINT "automation_rules_trigger_bus_check" CHECK(trigger_bus in ('chat', 'domain')),
	CONSTRAINT "automation_rules_origin_check" CHECK(origin in ('user', 'buddy')),
	CONSTRAINT "automation_rules_trigger_type_check" CHECK((trigger_bus = 'chat' AND trigger_type in ('chatOpened', 'messageCommitted', 'messageEdited', 'variantSelected', 'turnStarted', 'turnCompleted', 'turnAborted', 'worldInfoActivated', 'personaSwitched', 'chatCreated', 'reactionsChanged', 'messageHidden', 'messagesDeleted', 'chatUpdated', 'wiEntryAttached', 'wiEntryDetached')) OR (trigger_bus = 'domain' AND trigger_type in ('character.updated', 'asset.created', 'persona.updated', 'world-info.updated'))),
	CONSTRAINT "automation_rules_counters_check" CHECK(cooldown_seconds >= 0 and max_fires_per_hour >= 0 and consecutive_errors >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_automation_rules`("id", "owner_id", "creation_request_id", "chat_id", "name", "description", "enabled", "origin", "position", "trigger_bus", "trigger_type", "predicate_cel", "rule_preset_id", "rule_preset_knobs", "actions", "match_automation_events", "suggest_on_refusal", "cooldown_seconds", "max_fires_per_hour", "time_zone", "consecutive_errors", "last_error", "last_fired_at", "created_at", "updated_at") SELECT "id", "owner_id", "creation_request_id", "chat_id", "name", "description", "enabled", "origin", "position", "trigger_bus", "trigger_type", "predicate_cel", "rule_preset_id", "rule_preset_knobs", "actions", "match_automation_events", "suggest_on_refusal", "cooldown_seconds", "max_fires_per_hour", "time_zone", "consecutive_errors", "last_error", "last_fired_at", "created_at", "updated_at" FROM `automation_rules`;--> statement-breakpoint
DROP TABLE `automation_rules`;--> statement-breakpoint
ALTER TABLE `__new_automation_rules` RENAME TO `automation_rules`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `automation_rules_chat_enabled` ON `automation_rules` (`chat_id`,`enabled`,`trigger_type`);--> statement-breakpoint
CREATE INDEX `automation_rules_owner_idx` ON `automation_rules` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_rules_owner_creation_request_unique` ON `automation_rules` (`owner_id`,`creation_request_id`);--> statement-breakpoint
CREATE TABLE `__new_agent_grants` (
	`agent_user_id` text NOT NULL,
	`action` text NOT NULL,
	`granted_at` integer NOT NULL,
	PRIMARY KEY(`agent_user_id`, `action`),
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_grants_action_check" CHECK(action in ('workspace-write', 'build', 'test-run', 'propose', 'settings'))
);
--> statement-breakpoint
INSERT INTO `__new_agent_grants`("agent_user_id", "action", "granted_at") SELECT "agent_user_id", "action", "granted_at" FROM `agent_grants`;--> statement-breakpoint
DROP TABLE `agent_grants`;--> statement-breakpoint
ALTER TABLE `__new_agent_grants` RENAME TO `agent_grants`;--> statement-breakpoint
CREATE TABLE `__new_buddy_drawn_sheets` (
	`owner_user_id` text NOT NULL,
	`sheet_asset_id` text NOT NULL,
	`number` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner_user_id`, `sheet_asset_id`),
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sheet_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_buddy_drawn_sheets`("owner_user_id", "sheet_asset_id", "number", "created_at") SELECT "owner_user_id", "sheet_asset_id", (SELECT COUNT(*) FROM `buddy_drawn_sheets` AS earlier WHERE earlier.owner_user_id = buddy_drawn_sheets.owner_user_id AND (earlier.created_at < buddy_drawn_sheets.created_at OR (earlier.created_at = buddy_drawn_sheets.created_at AND earlier.sheet_asset_id < buddy_drawn_sheets.sheet_asset_id))) + 1, "created_at" FROM `buddy_drawn_sheets`;--> statement-breakpoint
DROP TABLE `buddy_drawn_sheets`;--> statement-breakpoint
ALTER TABLE `__new_buddy_drawn_sheets` RENAME TO `buddy_drawn_sheets`;--> statement-breakpoint
CREATE INDEX `buddy_drawn_sheets_sheet_asset_idx` ON `buddy_drawn_sheets` (`sheet_asset_id`);--> statement-breakpoint
CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_user_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`seq` integer NOT NULL,
	`read_at` integer,
	`dismissed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notifications_type_check" CHECK(type in ('invite', 'kicked', 'handoff-nominated', 'handoff-accepted', 'deferred-turn-dropped', 'automation-notice', 'plugin-disabled', 'plugins-awaiting-consent', 'buddy-proposal-waiting', 'buddy-build-landed', 'buddy-build-failed', 'buddy-cap-reached', 'buddy-needs-input', 'buddy-model-unreachable'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at") SELECT "id", "recipient_user_id", "type", "payload", "seq", "read_at", "dismissed_at", "created_at" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_recipient_seq_unique` ON `notifications` (`recipient_user_id`,`seq`);--> statement-breakpoint
CREATE TABLE `__new_workload_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`mode` text DEFAULT 'singular' NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`cadence` text NOT NULL,
	`next_run_at` integer NOT NULL,
	`last_run_at` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "workload_schedules_kind_check" CHECK(kind in ('index', 'distill-characters', 'compute-themes', 'memory-backfill', 'group-character-backfill', 'compute-cooccurrence', 'find-duplicates', 'csls', 'assets-backfill', 'assets-gc', 'assets-fsck', 'assets-rebuild-index', 'import-st', 'import-token-usage-backfill', 'import-bundle', 'reconcile-stats', 'refresh-model-catalog', 'reconcile-world-state', 'databank-ingest', 'databank-reindex', 'refine-score-sweep', 'buddy-build')),
	CONSTRAINT "workload_schedules_mode_check" CHECK(mode in ('singular', 'bulk')),
	CONSTRAINT "workload_schedules_cadence_check" CHECK(cadence in ('hourly', 'daily', 'weekly', 'monthly'))
);
--> statement-breakpoint
INSERT INTO `__new_workload_schedules`("id", "owner_id", "kind", "mode", "params", "cadence", "next_run_at", "last_run_at", "enabled", "created_at", "updated_at") SELECT "id", "owner_id", "kind", "mode", "params", "cadence", "next_run_at", "last_run_at", "enabled", "created_at", "updated_at" FROM `workload_schedules`;--> statement-breakpoint
DROP TABLE `workload_schedules`;--> statement-breakpoint
ALTER TABLE `__new_workload_schedules` RENAME TO `workload_schedules`;--> statement-breakpoint
CREATE INDEX `workload_schedules_owner_idx` ON `workload_schedules` (`owner_id`);--> statement-breakpoint
CREATE TABLE `__new_workloads` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`mode` text DEFAULT 'singular' NOT NULL,
	`admission_key` text DEFAULT 'none' NOT NULL,
	`lane` text DEFAULT 'sweep' NOT NULL,
	`transient` integer DEFAULT false NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`result` text,
	`progress` text,
	`owner_id` text,
	`funder_user_id` text,
	`admission_system` integer DEFAULT true NOT NULL,
	`depends_on` text,
	`error` text,
	`scheduled_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`respawns` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`funder_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "workloads_kind_check" CHECK(kind in ('index', 'distill-characters', 'compute-themes', 'memory-backfill', 'group-character-backfill', 'compute-cooccurrence', 'find-duplicates', 'csls', 'assets-backfill', 'assets-gc', 'assets-fsck', 'assets-rebuild-index', 'import-st', 'import-token-usage-backfill', 'import-bundle', 'reconcile-stats', 'refresh-model-catalog', 'reconcile-world-state', 'databank-ingest', 'databank-reindex', 'refine-score-sweep', 'buddy-build')),
	CONSTRAINT "workloads_status_check" CHECK(status in ('queued', 'running', 'succeeded', 'failed', 'cancelling', 'cancelled', 'worker_died')),
	CONSTRAINT "workloads_mode_check" CHECK(mode in ('singular', 'bulk')),
	CONSTRAINT "workloads_lane_check" CHECK(lane in ('interactive', 'sweep', 'agent'))
);
--> statement-breakpoint
INSERT INTO `__new_workloads`("id", "kind", "status", "mode", "admission_key", "lane", "transient", "params", "result", "progress", "owner_id", "funder_user_id", "admission_system", "depends_on", "error", "scheduled_at", "created_at", "updated_at", "respawns") SELECT "id", "kind", "status", "mode", "admission_key", "lane", "transient", "params", "result", "progress", "owner_id", "funder_user_id", "admission_system", "depends_on", "error", "scheduled_at", "created_at", "updated_at", "respawns" FROM `workloads`;--> statement-breakpoint
DROP TABLE `workloads`;--> statement-breakpoint
ALTER TABLE `__new_workloads` RENAME TO `workloads`;--> statement-breakpoint
CREATE UNIQUE INDEX `workloads_mode_active_singular_owned` ON `workloads` (`kind`,`owner_id`,`admission_key`) WHERE status in ('queued', 'running', 'cancelling') and mode = 'singular' and admission_system = 0;--> statement-breakpoint
CREATE UNIQUE INDEX `workloads_mode_active_singular_system` ON `workloads` (`kind`,`admission_key`) WHERE status in ('queued', 'running', 'cancelling') and mode = 'singular' and admission_system = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `workloads_mode_active_bulk` ON `workloads` (`kind`,`admission_key`) WHERE status in ('queued', 'running', 'cancelling') and mode = 'bulk';--> statement-breakpoint
CREATE INDEX `workloads_owner_idx` ON `workloads` (`owner_id`);--> statement-breakpoint
CREATE INDEX `workloads_funder_idx` ON `workloads` (`funder_user_id`);