-- 项目申请记录所选收费版本；许可数与版本同步写入公司许可数管理。
ALTER TABLE projects ADD COLUMN IF NOT EXISTS edition_code varchar(32);
COMMENT ON COLUMN projects.edition_code IS '项目申请时选择的收费版本编码';
