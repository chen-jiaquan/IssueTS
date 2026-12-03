-- 项目计划页“负载矩阵”按钮权限：LOAD_MATRIX_VIEW 为菜单权限，不能在按钮权限页签配置。
INSERT INTO permissions(code, module, name, "desc", allow, is_menu, no_assign)
VALUES (
  'PLAN_LOAD_MATRIX', '项目计划', '负载矩阵', '项目计划页跳转负载矩阵',
  jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false
)
ON CONFLICT (code) DO UPDATE
SET module = EXCLUDED.module, name = EXCLUDED.name, "desc" = EXCLUDED."desc",
    allow = EXCLUDED.allow, is_menu = false, no_assign = false;

-- 默认授权：与 V81 项目计划按钮保持一致。
INSERT INTO role_button_permissions(role_code, project_code, perm_code)
SELECT r.code, p.code, 'PLAN_LOAD_MATRIX'
FROM roles r
CROSS JOIN (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
) p
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT role_code, project_code, perm_code
FROM role_button_permissions
WHERE perm_code = 'PLAN_LOAD_MATRIX'
ON CONFLICT DO NOTHING;
