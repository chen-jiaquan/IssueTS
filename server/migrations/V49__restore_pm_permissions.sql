-- 修复项目经理（R02）默认权限缺失：
-- V24 将权限位/预警规则/DASH_ALERT 标记为禁止分配并清除了非管理员授权；
-- V47 虽恢复部分权限位，但存量库仍可能被旧 seed 回写，且 DASH_ALERT 一直未补回。
UPDATE permissions
SET no_assign = false
WHERE code IN ('DASH_ALERT', 'SECURITY_TAB_PERMISSIONS', 'SECURITY_TAB_ALERTS');

-- 新库中角色由 seed 在迁移之后创建，需守卫避免外键冲突；存量库行为不变。
INSERT INTO role_permissions(role_code, perm_code)
SELECT 'R02', p.code
FROM permissions p
WHERE p.code IN ('DASH_ALERT', 'SECURITY_TAB_PERMISSIONS', 'SECURITY_TAB_ALERTS')
  AND EXISTS (SELECT 1 FROM roles WHERE code = 'R02')
ON CONFLICT DO NOTHING;

-- 项目计划日历页签对所有角色只读开放，防止同版本号迁移漏执行时项目经理缺少该页签。
INSERT INTO role_permissions(role_code, perm_code)
SELECT r.code, 'ARCHIVE_TAB_PLAN_CALENDAR'
FROM roles r
WHERE r.name IN ('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员')
ON CONFLICT DO NOTHING;
