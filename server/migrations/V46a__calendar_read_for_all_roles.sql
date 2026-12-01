-- 项目计划日历页签对所有角色只读开放；新增/修改/删除仍由后端限制为系统管理员。
UPDATE permissions
SET allow = jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员')
WHERE code = 'ARCHIVE_TAB_PLAN_CALENDAR';

INSERT INTO role_permissions (role_code, perm_code)
SELECT r.code, 'ARCHIVE_TAB_PLAN_CALENDAR'
FROM roles r
WHERE r.name IN ('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员')
ON CONFLICT (role_code, perm_code) DO NOTHING;
