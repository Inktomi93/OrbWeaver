PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_connection_bindings` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_kind` text NOT NULL,
	`user_id` text,
	`rule_id` text,
	`plugin_id` text,
	`task` text NOT NULL,
	`connection_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rule_id`) REFERENCES `automation_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plugin_id`) REFERENCES `plugins`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `user_connections`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "connection_bindings_actor_kind_check" CHECK(actor_kind in ('user', 'automation-rule', 'plugin-grant')),
	CONSTRAINT "connection_bindings_task_check" CHECK(task in ('chat', 'summarize', 'generateImage', 'embed', 'imageEmbed', 'rerank', 'buddy')),
	CONSTRAINT "connection_bindings_actor_shape_check" CHECK((actor_kind = 'user' and user_id is not null and rule_id is null and plugin_id is null) or (actor_kind = 'automation-rule' and rule_id is not null and user_id is null and plugin_id is null) or (actor_kind = 'plugin-grant' and plugin_id is not null and user_id is null and rule_id is null))
);
--> statement-breakpoint
INSERT INTO `__new_connection_bindings`("id", "actor_kind", "user_id", "rule_id", "plugin_id", "task", "connection_id") SELECT "id", "actor_kind", "user_id", "rule_id", "plugin_id", "task", "connection_id" FROM `connection_bindings`;--> statement-breakpoint
DROP TABLE `connection_bindings`;--> statement-breakpoint
ALTER TABLE `__new_connection_bindings` RENAME TO `connection_bindings`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `connection_bindings_user_task_unique` ON `connection_bindings` (`user_id`,`task`) WHERE "connection_bindings"."actor_kind" = 'user';--> statement-breakpoint
CREATE UNIQUE INDEX `connection_bindings_rule_task_unique` ON `connection_bindings` (`rule_id`,`task`) WHERE "connection_bindings"."actor_kind" = 'automation-rule';--> statement-breakpoint
CREATE UNIQUE INDEX `connection_bindings_plugin_task_unique` ON `connection_bindings` (`plugin_id`,`task`) WHERE "connection_bindings"."actor_kind" = 'plugin-grant';--> statement-breakpoint
CREATE INDEX `connection_bindings_connection_idx` ON `connection_bindings` (`connection_id`);