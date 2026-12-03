-- 项目计划页按钮权限：按页面实际按钮补齐可配置项。
INSERT INTO permissions(code, module, name, "desc", allow, is_menu, no_assign)
VALUES
  ('PLAN_BATCH_CREATE', '项目计划', '批量新增行', '项目计划批量新增行',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_BATCH_EDIT', '项目计划', '批量修改', '项目计划批量修改',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_SAVE', '项目计划', '保存更改', '保存项目计划更改并生成版本',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_DELETE_SELECTED', '项目计划', '删除选中', '删除选中的项目计划',
   jsonb_build_array('管理员', '项目经理'), false, false),
  ('PLAN_CLEAR_DRAFT', '项目计划', '清理空行', '清理项目计划空行',
   jsonb_build_array('管理员', '项目经理'), false, false),
  ('PLAN_COLUMN_SETTING', '项目计划', '列设置', '项目计划列显隐与顺序设置',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('PLAN_LOCK', '项目计划', '锁定行列', '项目计划表头与数据列锁定',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('PLAN_HIDE_TABLE', '项目计划', '隐藏表格', '隐藏或显示项目计划表格',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('PLAN_SHOW_GANTT', '项目计划', '显示甘特图', '显示或隐藏项目计划甘特图',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '开发人员', '客户测试人员'), false, false),
  ('PLAN_VERSION_CHANGE', '项目计划', '变更计划版本', '选择历史版本复制为可编辑副本',
   jsonb_build_array('管理员', '项目经理', '交付顾问', '客户测试人员'), false, false),
  ('PLAN_VERSION_DELETE', '项目计划', '删除版本', '删除选中的历史计划版本',
   jsonb_build_array('管理员', '项目经理'), false, false)
ON CONFLICT (code) DO UPDATE
SET module = EXCLUDED.module, name = EXCLUDED.name, "desc" = EXCLUDED."desc",
    allow = EXCLUDED.allow, is_menu = false, no_assign = false;

-- 对齐截图按钮文字。
UPDATE permissions SET name = '导入 Excel' WHERE code = 'PLAN_IMPORT';
UPDATE permissions SET name = '导出 Excel' WHERE code = 'PLAN_EXPORT';

-- 默认授权：管理员和全部非管理员角色在 ALL 及已启用项目上拥有这些按钮权限。
INSERT INTO role_button_permissions(role_code, project_code, perm_code)
SELECT r.code, p.code, perm.code
FROM roles r
CROSS JOIN (
  SELECT 'ALL'::text AS code
  UNION
  SELECT code FROM projects WHERE enabled
) p
CROSS JOIN permissions perm
WHERE perm.code IN (
  'PLAN_BATCH_CREATE', 'PLAN_BATCH_EDIT', 'PLAN_SAVE', 'PLAN_DELETE_SELECTED',
  'PLAN_CLEAR_DRAFT', 'PLAN_COLUMN_SETTING', 'PLAN_LOCK', 'PLAN_HIDE_TABLE',
  'PLAN_SHOW_GANTT', 'PLAN_VERSION_CHANGE', 'PLAN_VERSION_DELETE'
)
ON CONFLICT DO NOTHING;

-- 镜像到运行时权限表，保证页面按钮显示与后端鉴权一致。
INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT role_code, project_code, perm_code FROM role_button_permissions
WHERE perm_code IN (
  'PLAN_BATCH_CREATE', 'PLAN_BATCH_EDIT', 'PLAN_SAVE', 'PLAN_DELETE_SELECTED',
  'PLAN_CLEAR_DRAFT', 'PLAN_COLUMN_SETTING', 'PLAN_LOCK', 'PLAN_HIDE_TABLE',
  'PLAN_SHOW_GANTT', 'PLAN_VERSION_CHANGE', 'PLAN_VERSION_DELETE'
)
ON CONFLICT DO NOTHING;
