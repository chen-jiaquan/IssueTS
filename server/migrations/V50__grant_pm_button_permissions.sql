-- 项目经理已具备 PERMISSION_MANAGE，补充按钮权限页签入口，保持权限维护能力一致。
UPDATE permissions
SET allow = allow || '"项目经理"'::jsonb
WHERE code = 'SECURITY_TAB_BUTTON_DATA' AND NOT (allow ? '项目经理');

-- 新库中角色由 seed 在迁移之后创建，需守卫避免外键冲突；权限本身由 seed 的 PERMS.allow 补回。
INSERT INTO role_permissions(role_code, perm_code)
SELECT 'R02', 'SECURITY_TAB_BUTTON_DATA'
WHERE EXISTS (SELECT 1 FROM roles WHERE code = 'R02')
ON CONFLICT DO NOTHING;
