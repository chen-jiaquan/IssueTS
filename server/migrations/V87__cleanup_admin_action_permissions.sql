-- 管理员角色默认拥有全部按钮/字段权限，不参与“按钮权限”页配置。
-- 清理历史遗留的显式授权行，避免覆盖默认全量权限（例如工作台待办/通知按钮缺失）。
DELETE FROM role_button_permissions
WHERE role_code IN (SELECT code FROM roles WHERE code = 'R01' OR name = '管理员');

DELETE FROM role_field_permissions
WHERE role_code IN (SELECT code FROM roles WHERE code = 'R01' OR name = '管理员');
