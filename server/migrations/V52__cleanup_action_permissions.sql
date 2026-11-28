-- 按钮权限页只保留有实际页面按钮的配置项；清理已移除分组和无效按钮的历史配置。
DELETE FROM role_button_permissions
WHERE perm_code IN (
  'DASH_NOTICE', 'DASH_TODO', 'DASH_ALERT', 'PROJECT_ALL',
  'USER_MANAGE', 'ROLE_MANAGE', 'PERMISSION_MANAGE',
  'ISSUE_ASSIGN', 'ISSUE_SOLUTION', 'ISSUE_VERIFY', 'ISSUE_RETEST', 'ISSUE_CLOSE'
);

DELETE FROM role_field_permissions WHERE module IN ('dashboard', 'security');
