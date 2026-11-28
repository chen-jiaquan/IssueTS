-- 系统备份：手工/自动备份支持自定义存放目录

ALTER TABLE backup_config
  ADD COLUMN IF NOT EXISTS backup_dir text NOT NULL DEFAULT '';

ALTER TABLE backup_records
  ADD COLUMN IF NOT EXISTS backup_dir text NOT NULL DEFAULT '';

COMMENT ON COLUMN backup_config.backup_dir IS '自动备份目录；留空使用服务端默认 BACKUP_DIR';
COMMENT ON COLUMN backup_records.backup_dir IS '该次备份选择的目录；留空表示服务端默认 BACKUP_DIR';
