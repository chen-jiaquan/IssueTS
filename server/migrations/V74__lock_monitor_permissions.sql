-- 监控类权限可改写 .env 与强制下线会话，禁止分配给非管理员角色。
UPDATE permissions
SET no_assign = true
WHERE code IN ('SECURITY_TAB_USER_MONITOR', 'SECURITY_TAB_SYSTEM_MONITOR');

DELETE FROM role_permissions
WHERE perm_code IN ('SECURITY_TAB_USER_MONITOR', 'SECURITY_TAB_SYSTEM_MONITOR')
  AND role_code <> 'R01';
