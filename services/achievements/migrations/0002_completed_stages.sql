-- Add-only: stores the compound `{questLineId}:{stageId}` ids of
-- every quest stage a user has finished. The achievements service
-- reads it from the snapshot via the existing JSON round-trip and
-- `StageCompletedBadgeRule` matches on membership. Pre-existing
-- rows have no column; the service treats a missing value as an
-- empty list so no migration pass over old rows is needed.

ALTER TABLE user_snapshots
  ADD COLUMN completedStagesJson TEXT NOT NULL DEFAULT '[]';
