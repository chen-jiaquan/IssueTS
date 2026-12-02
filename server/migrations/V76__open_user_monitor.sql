-- 用户监控对非管理员开放：可按角色授权，查看在线用户并强制下线；系统状态监控仍仅管理员。
UPDATE permissions
SET no_assign = false,
    allow = jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员')
WHERE code = 'SECURITY_TAB_USER_MONITOR';

-- 全局默认与每个项目都补齐授权，保证非管理员按项目登录后具备用户监控权限。
INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT r.code, 'ALL', 'SECURITY_TAB_USER_MONITOR'
FROM roles r
WHERE r.code <> 'R01'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT r.code, p.code, 'SECURITY_TAB_USER_MONITOR'
FROM roles r
CROSS JOIN projects p
WHERE r.code <> 'R01'
ON CONFLICT DO NOTHING;
