-- 为后续新增的菜单/功能补齐权限位，确保可在“角色权限”中分配
INSERT INTO permissions (code, module, name, "desc", allow, no_assign) VALUES
  ('PLAN_VIEW', '项目计划', '查看项目计划', '项目计划清单与首页项目计划统计', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false),
  ('LOAD_MATRIX_VIEW', '数据统计', '查看人员负载矩阵', '按人员/项目查看负载矩阵', jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false),
  ('SECURITY_TAB_USER_MONITOR', '用户与权限', '二级菜单·用户监控', '用户与权限-用户监控页签', jsonb_build_array('管理员'), false),
  ('SECURITY_TAB_SYSTEM_MONITOR', '用户与权限', '二级菜单·系统状态监控', '用户与权限-系统状态监控页签', jsonb_build_array('管理员'), false),
  ('ARCHIVE_TAB_PLAN_CALENDAR', '基础档案', '二级菜单·项目计划日历', '基础档案-项目计划日历页签', jsonb_build_array('管理员'), false)
ON CONFLICT (code) DO UPDATE SET
  module = EXCLUDED.module, name = EXCLUDED.name, "desc" = EXCLUDED."desc",
  allow = EXCLUDED.allow, no_assign = EXCLUDED.no_assign;

INSERT INTO role_permissions (role_code, perm_code)
SELECT r.code, v.code
FROM roles r
JOIN (VALUES
  ('PLAN_VIEW',                  ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('LOAD_MATRIX_VIEW',           ARRAY['管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员']),
  ('SECURITY_TAB_USER_MONITOR',  ARRAY['管理员']),
  ('SECURITY_TAB_SYSTEM_MONITOR',ARRAY['管理员']),
  ('ARCHIVE_TAB_PLAN_CALENDAR',  ARRAY['管理员'])
) AS v(code, names) ON r.name = ANY(v.names)
ON CONFLICT (role_code, perm_code) DO NOTHING;
