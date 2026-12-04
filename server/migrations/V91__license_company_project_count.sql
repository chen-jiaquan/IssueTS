-- 公司许可：关联项目数改为可维护字段，初始按项目档案回填
ALTER TABLE license_companies
  ADD COLUMN IF NOT EXISTS project_count int NOT NULL DEFAULT 0 CHECK (project_count >= 0);

UPDATE license_companies c
SET project_count = (
  SELECT count(*)::int
  FROM projects p
  WHERE btrim(p.company_name) = btrim(c.company_name)
);

COMMENT ON COLUMN license_companies.project_count IS '公司关联项目数，可在许可管理中调整并用于监控展示，不拦截项目注册/新增';
