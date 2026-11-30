CREATE TABLE `agent_grants` (
	`agent_user_id` text NOT NULL,
	`action` text NOT NULL,
	`granted_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`agent_user_id`, `action`),
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "agent_grants_action_check" CHECK(action in ('speak', 'tool-propose', 'workspace-write', 'build', 'test-run', 'propose'))
);
