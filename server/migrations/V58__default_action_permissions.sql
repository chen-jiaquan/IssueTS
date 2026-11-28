-- 默认所有非管理员角色在所有项目拥有全部可配置按钮权限和字段权限。
-- 管理员角色默认拥有全部权限，且不参与按钮权限页配置。

INSERT INTO role_button_permissions(role_code, project_code, perm_code)
SELECT r.code, p.code, perm.code
FROM roles r
CROSS JOIN (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
) p
CROSS JOIN permissions perm
WHERE (r.code <> 'R01' AND r.name <> '管理员')
  AND perm.is_menu = false
  AND perm.no_assign = false
ON CONFLICT DO NOTHING;

INSERT INTO role_field_permissions(role_code, project_code, module, field_key, mode)
SELECT r.code, p.code, f.module, f.field_key, 'edit'
FROM roles r
CROSS JOIN (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
) p
CROSS JOIN (VALUES
  ('plan', 'title'), ('plan', 'project'), ('plan', 'owner'),
  ('plan', 'assistant1'), ('plan', 'assistant2'),
  ('plan', 'start_date'), ('plan', 'end_date'),
  ('plan', 'actual_start_date'), ('plan', 'actual_end_date'),
  ('plan', 'day_rate'), ('plan', 'adjusted_hours'), ('plan', 'note'),
  ('issue', 'stage'), ('issue', 'type'), ('issue', 'module'), ('issue', 'desc'),
  ('issue', 'priority'), ('issue', 'impact'), ('issue', 'reporter'), ('issue', 'reported_at'),
  ('issue', 'owner'), ('issue', 'plan_start'), ('issue', 'plan_end'),
  ('issue', 'developer'), ('issue', 'solution'), ('issue', 'pending_test'),
  ('issue', 'resolved_at'), ('issue', 'customer_test'), ('issue', 'customer_test_done')
) AS f(module, field_key)
WHERE r.code <> 'R01' AND r.name <> '管理员'
ON CONFLICT DO NOTHING;

-- 已定义的自定义字段同样默认可编辑。
INSERT INTO role_field_permissions(role_code, project_code, module, field_key, mode)
SELECT r.code, p.code, cf.module, cf.key, 'edit'
FROM roles r
CROSS JOIN (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
) p
CROSS JOIN custom_fields cf
WHERE r.code <> 'R01' AND r.name <> '管理员'
  AND cf.enabled
  AND cf.module IN ('plan', 'issue')
ON CONFLICT DO NOTHING;

-- 镜像到运行时权限表，保证页面默认勾选与真正鉴权一致。
INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT role_code, project_code, perm_code FROM role_button_permissions
ON CONFLICT DO NOTHING;
