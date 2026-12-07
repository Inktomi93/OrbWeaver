-- An owner's stored long prompt-cache lifetime resets to the shipped short default; a corrupt row is skipped.
UPDATE `user_connections` SET `prompt_cache` = json_set(`prompt_cache`, '$.ttl', '5m') WHERE CASE WHEN json_valid(`prompt_cache`) THEN json_extract(`prompt_cache`, '$.ttl') END = '1h';
