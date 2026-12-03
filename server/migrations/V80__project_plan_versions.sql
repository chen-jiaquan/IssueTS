-- 项目计划版本：保存每次计划清单的完整快照，支持变更版本与多版本对比。
-- 当前可编辑清单仍存放在 project_plans，避免影响既有编辑/导入/导出链路。
CREATE TABLE IF NOT EXISTS project_plan_versions (
  id bigserial PRIMARY KEY,
  project varchar(32) NOT NULL REFERENCES projects(code),
  version_no varchar(32),
  title varchar(100),
  source_version_id bigint REFERENCES project_plan_versions(id) ON DELETE SET NULL,
  status varchar(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active')),
  is_current boolean NOT NULL DEFAULT false,
  snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  row_count integer NOT NULL DEFAULT 0,
  remark text,
  created_by varchar(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  saved_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_project_plan_versions_no
  ON project_plan_versions(project, version_no) WHERE version_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_plan_versions_current
  ON project_plan_versions(project) WHERE is_current;
CREATE INDEX IF NOT EXISTS idx_project_plan_versions_project_status
  ON project_plan_versions(project, status, saved_at DESC);

COMMENT ON TABLE project_plan_versions IS '项目计划版本快照；draft 为正在编辑的副本，active 为已保存版本';
COMMENT ON COLUMN project_plan_versions.snapshot IS 'project_plans 行快照 JSON 数组，含层级与派生字段';
COMMENT ON COLUMN project_plan_versions.is_current IS '项目当前正在编辑/展示的版本，每个项目最多一条';
