-- 项目计划导入 Excel 从 ISSUE_IMPORT 拆出独立的 PLAN_IMPORT 按钮权限。
INSERT INTO permissions(code, module, name, "desc", allow, is_menu, no_assign)
VALUES ('PLAN_IMPORT', '项目计划', '导入计划', '导入计划清单 Excel',
        jsonb_build_array('管理员', '项目经理'), false, false)
ON CONFLICT (code) DO UPDATE
SET module = EXCLUDED.module,
    name = EXCLUDED.name,
    "desc" = EXCLUDED."desc",
    is_menu = false,
    no_assign = false;

-- 保留原有可导入 Excel 的角色：凡是有 ISSUE_IMPORT 的角色都补上导入计划权限。
INSERT INTO role_permissions(role_code, perm_code)
SELECT DISTINCT rp.role_code, 'PLAN_IMPORT'
FROM role_permissions rp
WHERE rp.perm_code = 'ISSUE_IMPORT'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, perm_code)
SELECT r.code, 'PLAN_IMPORT'
FROM roles r
WHERE r.code = 'R01' OR r.name = '管理员'
ON CONFLICT DO NOTHING;
