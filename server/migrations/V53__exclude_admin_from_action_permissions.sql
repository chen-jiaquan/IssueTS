-- 管理员角色默认拥有全部权限，不再通过“按钮权限”页进行配置。
DELETE FROM role_button_permissions
WHERE role_code IN (SELECT code FROM roles WHERE code = 'R01' OR name = '管理员');

DELETE FROM role_field_permissions
WHERE role_code IN (SELECT code FROM roles WHERE code = 'R01' OR name = '管理员');
