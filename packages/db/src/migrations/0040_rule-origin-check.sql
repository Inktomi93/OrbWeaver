PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_agent_grants` (
	`agent_user_id` text NOT NULL,
	`action` text NOT NULL,
	`granted_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`agent_user_id`, `action`),
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_grants_action_check" CHECK(action in ('speak', 'tool-propose', 'workspace-write', 'build', 'test-run', 'propose', 'settings'))
);
--> statement-breakpoint
INSERT INTO `__new_agent_grants`("agent_user_id", "action", "granted_at") SELECT "agent_user_id", "action", "granted_at" FROM `agent_grants`;--> statement-breakpoint
DROP TABLE `agent_grants`;--> statement-breakpoint
ALTER TABLE `__new_agent_grants` RENAME TO `agent_grants`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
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
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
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
CREATE INDEX `automation_rules_chat_enabled` ON `automation_rules` (`chat_id`,`enabled`,`trigger_type`);--> statement-breakpoint
CREATE INDEX `automation_rules_owner_idx` ON `automation_rules` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_rules_owner_creation_request_unique` ON `automation_rules` (`owner_id`,`creation_request_id`);