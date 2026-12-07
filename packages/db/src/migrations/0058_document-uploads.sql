CREATE TABLE `document_uploads` (
	`credential_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`purpose` text NOT NULL,
	`file_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`credential_id`, `content_hash`, `purpose`),
	FOREIGN KEY (`credential_id`) REFERENCES `user_credentials`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "document_uploads_purpose_check" CHECK(purpose in ('text_recognition', 'rich_layout_recognition'))
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_spend_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`cost_usd` real NOT NULL,
	`created_at` integer NOT NULL,
	`model` text,
	`provider` text,
	`notional` integer DEFAULT false NOT NULL,
	`estimated` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "spend_ledger_kind_check" CHECK(kind in ('compaction', 'image-extraction', 'image-caption', 'retired-canon', 'buddy', 'document-parse'))
);
--> statement-breakpoint
INSERT INTO `__new_spend_ledger`("id", "owner_id", "kind", "cost_usd", "created_at", "model", "provider", "notional", "estimated") SELECT "id", "owner_id", "kind", "cost_usd", "created_at", "model", "provider", "notional", "estimated" FROM `spend_ledger`;--> statement-breakpoint
DROP TABLE `spend_ledger`;--> statement-breakpoint
ALTER TABLE `__new_spend_ledger` RENAME TO `spend_ledger`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `spend_ledger_owner_idx` ON `spend_ledger` (`owner_id`,`created_at`);