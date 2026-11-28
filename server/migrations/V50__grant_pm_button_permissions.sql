-- 项目经理已具备 PERMISSION_MANAGE，补充按钮权限页签入口，保持权限维护能力一致。
UPDATE permissions
SET allow = allow || '"项目经理"'::jsonb
WHERE code = 'SECURITY_TAB_BUTTON_DATA' AND NOT (allow ? '项目经理');

INSERT INTO role_permissions(role_code, perm_code)
SELECT 'R02', 'SECURITY_TAB_BUTTON_DATA'
ON CONFLICT DO NOTHING;
