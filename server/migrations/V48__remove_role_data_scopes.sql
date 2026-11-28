-- 取消按角色 × 首页菜单分组配置项目可见范围：该能力已由人员档案和用户档案承担
DROP TABLE IF EXISTS role_data_scopes;

UPDATE permissions
SET name = '二级菜单·按钮权限',
    "desc" = '用户与权限-按钮权限页签'
WHERE code = 'SECURITY_TAB_BUTTON_DATA';
