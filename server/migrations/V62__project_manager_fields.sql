-- 项目申请第二步填写的项目负责人信息，随项目申请一并提交保存。
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS manager_code varchar(16),
  ADD COLUMN IF NOT EXISTS manager_name varchar(64),
  ADD COLUMN IF NOT EXISTS manager_phone varchar(32),
  ADD COLUMN IF NOT EXISTS manager_email varchar(128);
COMMENT ON COLUMN projects.manager_code IS '项目负责人编码';
COMMENT ON COLUMN projects.manager_name IS '项目负责人（项目经理）姓名';
COMMENT ON COLUMN projects.manager_phone IS '项目负责人联系人电话';
COMMENT ON COLUMN projects.manager_email IS '项目负责人邮箱';
