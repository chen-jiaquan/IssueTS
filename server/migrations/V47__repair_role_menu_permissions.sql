-- 修复“角色权限已配置但登录后缺菜单”：
-- 1) 权限位/预警规则页签允许在角色权限矩阵中分配；
-- 2) 项目经理补回默认菜单权限；
-- 3) 系统设置与 v27 保持一致，默认授权项目经理。
UPDATE permissions SET no_assign = false
WHERE code IN ('SECURITY_TAB_PERMISSIONS', 'SECURITY_TAB_ALERTS');

UPDATE permissions
SET allow = allow || '"项目经理"'::jsonb
WHERE code = 'SECURITY_TAB_SETTINGS' AND NOT (allow ? '项目经理');

INSERT INTO role_permissions(role_code, perm_code)
SELECT r.code, p.code
FROM permissions p
JOIN roles r ON true
JOIN jsonb_array_elements_text(p.allow) AS a(name) ON a.name = r.name
WHERE p.code IN ('SECURITY_TAB_PERMISSIONS', 'SECURITY_TAB_ALERTS', 'SECURITY_TAB_SETTINGS')
ON CONFLICT DO NOTHING;
