-- A credit read states the body it answers with.
--
-- A connection that declared a credits path was read as OpenRouter's reply shape, since that was the only shape. The shape is
-- now its own stated fact (`creditsReply`), and a path without one is not read. Each saved declaration that states a path and
-- no shape, on the server, is given the one shape that read assumed.
UPDATE `user_connections`
SET `declared` = json_set(`declared`, '$.server.creditsReply', 'openrouter')
WHERE json_valid(coalesce(`declared`, '{}'))
  AND json_type(coalesce(`declared`, '{}'), '$.server.creditsPath') = 'text'
  AND json_type(`declared`, '$.server.creditsReply') IS NULL;
