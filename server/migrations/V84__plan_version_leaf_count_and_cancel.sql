-- 版本条数统一按“末级计划条目”统计，与项目计划页 KPI 口径一致；
-- 同时记录变更前的清单快照，供“取消变更”时恢复。
ALTER TABLE project_plan_versions
  ADD COLUMN IF NOT EXISTS origin_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS origin_version_id bigint REFERENCES project_plan_versions(id) ON DELETE SET NULL;

-- 快照内没有任何子行引用的即为末级条目；兼容快照未带 has_children 的旧数据。
UPDATE project_plan_versions v
SET row_count = (
  SELECT count(*) FROM jsonb_array_elements(v.snapshot) r
  WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v.snapshot) c
    WHERE NULLIF(c->>'parent_id', '') = NULLIF(r->>'id', '')
  )
)
WHERE jsonb_typeof(v.snapshot) = 'array';

COMMENT ON COLUMN project_plan_versions.row_count IS '版本快照中末级计划条目数（不含由下级汇总的父级）';
COMMENT ON COLUMN project_plan_versions.origin_snapshot IS '变更版本前的清单快照，用于取消变更时恢复';
