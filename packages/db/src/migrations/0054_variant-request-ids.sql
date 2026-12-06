-- A variant's provider sidecar is keyed by the wire that served it, and its request ids get a column of their own.
--
-- The sidecar under `metadata.providerMetadata` was keyed by provider. Its parse is a closed union whose failure
-- degrades the whole metadata blob to empty, so a row left in the old shape would lose its reasoning window, rate limit
-- and sources too: every stored arm is rewritten here, and no read lifts the old shape. Each provider with a first-party
-- arm maps to the wire it always spoke. Any other value (a plugin arm, a shape no writer is known to have made) moves
-- whole into the `unknown` arm's `raw`, so nothing is lost and no wire is guessed.
ALTER TABLE `message_variants` ADD `request_ids` text;--> statement-breakpoint
UPDATE `message_variants`
SET `metadata` = json_set(
  json_remove(`metadata`, '$.providerMetadata.provider'),
  '$.providerMetadata.wire',
  CASE json_extract(`metadata`, '$.providerMetadata.provider')
    WHEN 'openrouter' THEN 'openai-compat'
    WHEN 'anthropic' THEN 'anthropic-messages'
    WHEN 'claude-sub' THEN 'agent-sdk'
  END
)
WHERE json_extract(`metadata`, '$.providerMetadata.provider') IN ('openrouter', 'anthropic', 'claude-sub')
  AND json_type(`metadata`, '$.providerMetadata.wire') IS NULL;
--> statement-breakpoint
UPDATE `message_variants`
SET `metadata` = json_set(`metadata`, '$.providerMetadata', json_object('wire', 'unknown', 'raw', json(json_extract(`metadata`, '$.providerMetadata'))))
WHERE json_type(`metadata`, '$.providerMetadata') IS NOT NULL
  AND json_type(`metadata`, '$.providerMetadata.wire') IS NULL;
