-- Stored refresh-model-catalog results written in the old { models, agentSdkModels } shape move to the
-- catalog outcome record: a counted refresh was complete, and a null count could not record why it stopped.
UPDATE `workloads`
SET `result` = json_object(
  'catalog',
  CASE
    WHEN json_type(`result`, '$.models') = 'integer'
      THEN json_object('state', 'complete', 'models', json_extract(`result`, '$.models'))
    ELSE json_object('state', 'failed', 'reason', 'The refresh did not finish, and this run is older than the record of why.')
  END,
  'agentSdkModels',
  json_extract(`result`, '$.agentSdkModels')
)
WHERE `kind` = 'refresh-model-catalog'
  AND `result` IS NOT NULL
  AND json_type(`result`, '$.models') IS NOT NULL
  AND json_type(`result`, '$.catalog') IS NULL;
