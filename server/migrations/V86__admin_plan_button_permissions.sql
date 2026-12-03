-- V81 只给管理员补齐了部分项目计划按钮，导致新增计划/复制行/导入导出等按钮对管理员不可见。
-- 管理员应默认拥有全部可配置的项目计划按钮，这里补齐缺失授权并镜像到运行时权限表。
INSERT INTO role_button_permissions(role_code, project_code, perm_code)
SELECT 'R01', p.code, perm.code
FROM (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
  UNION
  SELECT DISTINCT project_code FROM role_button_permissions WHERE role_code = 'R01'
) p
CROSS JOIN permissions perm
WHERE perm.code ~ '^PLAN_'
  AND perm.is_menu = false
  AND perm.no_assign = false
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT rbp.role_code, rbp.project_code, rbp.perm_code
FROM role_button_permissions rbp
JOIN permissions perm ON perm.code = rbp.perm_code
WHERE rbp.role_code = 'R01'
  AND perm.code ~ '^PLAN_'
  AND perm.is_menu = false
  AND perm.no_assign = false
ON CONFLICT DO NOTHING;
