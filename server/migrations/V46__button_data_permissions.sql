-- 新增“按钮权限”页签入口，以及按钮级权限位
INSERT INTO permissions (code, module, name, "desc", allow, no_assign, is_menu) VALUES
  ('SECURITY_TAB_BUTTON_DATA', '用户与权限', '二级菜单·按钮权限', '用户与权限-按钮权限页签', jsonb_build_array('管理员', '项目经理'), false, true),
  ('PLAN_CREATE', '项目计划', '新增计划', '项目计划新增/批量新增/导入', jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_EDIT', '项目计划', '编辑计划', '项目计划行内编辑与保存', jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_DELETE', '项目计划', '删除计划', '项目计划删除与清理空行', jsonb_build_array('管理员', '项目经理'), false, false),
  ('PLAN_EXPORT', '项目计划', '导出计划', '项目计划清单导出 Excel', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('ARCHIVE_CREATE', '基础档案', '新增档案', '基础档案新增操作', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('ARCHIVE_EDIT', '基础档案', '编辑档案', '基础档案编辑操作', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('ARCHIVE_DELETE', '基础档案', '删除档案', '基础档案删除操作', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('USER_MANAGE', '用户与权限', '管理用户', '新增/编辑/启停/重置用户', jsonb_build_array('管理员', '项目经理'), false, false),
  ('ROLE_MANAGE', '用户与权限', '管理角色', '新增/编辑/删除角色', jsonb_build_array('管理员', '项目经理'), false, false),
  ('PERMISSION_MANAGE', '用户与权限', '管理权限配置', '权限位与角色权限维护', jsonb_build_array('管理员', '项目经理'), false, false)
ON CONFLICT (code) DO UPDATE SET
  module = EXCLUDED.module, name = EXCLUDED.name, "desc" = EXCLUDED."desc",
  allow = EXCLUDED.allow, no_assign = EXCLUDED.no_assign, is_menu = EXCLUDED.is_menu;

INSERT INTO role_permissions (role_code, perm_code)
SELECT r.code, v.code
FROM roles r
JOIN (VALUES
  ('SECURITY_TAB_BUTTON_DATA', ARRAY['管理员', '项目经理']),
  ('PLAN_CREATE', ARRAY['管理员', '项目经理', '交付顾问', '客户测试人员']),
  ('PLAN_EDIT', ARRAY['管理员', '项目经理', '交付顾问', '客户测试人员']),
  ('PLAN_DELETE', ARRAY['管理员', '项目经理']),
  ('PLAN_EXPORT', ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('ARCHIVE_CREATE', ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('ARCHIVE_EDIT', ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('ARCHIVE_DELETE', ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('USER_MANAGE', ARRAY['管理员', '项目经理']),
  ('ROLE_MANAGE', ARRAY['管理员', '项目经理']),
  ('PERMISSION_MANAGE', ARRAY['管理员', '项目经理'])
) AS v(code, names) ON r.name = ANY(v.names)
ON CONFLICT (role_code, perm_code) DO NOTHING;

