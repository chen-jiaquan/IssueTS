-- 项目档案新增公司名称；仅系统管理员维护时必填，其他角色可为空。
ALTER TABLE projects ADD COLUMN IF NOT EXISTS company_name varchar(128);
COMMENT ON COLUMN projects.company_name IS '项目所属公司名称；系统管理员新增/编辑项目时必填';
