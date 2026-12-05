ALTER TABLE `character_stats` ADD `estimated_cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `daily_stats` ADD `estimated_cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `model_stats` ADD `estimated_cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `owner_stats` ADD `estimated_cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `spend_ledger` ADD `estimated` integer DEFAULT false NOT NULL;