-- 项目计划清单被清空后，历史版本快照已没有对应的可编辑数据。
-- 清理孤立版本，避免前台下拉仍可选择 V1/V2 等版本号。
DELETE FROM project_plan_versions v
WHERE NOT EXISTS (
  SELECT 1 FROM project_plans p WHERE p.project = v.project
);
