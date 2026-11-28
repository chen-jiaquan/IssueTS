-- 项目计划列显示配置：按用户 + 项目隔离，保存勾选的可见列
CREATE TABLE IF NOT EXISTS project_plan_column_settings (
  user_id      bigint      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_code varchar(32) NOT NULL,
  visible_keys text[]      NOT NULL DEFAULT '{}',
  updated_at   timestamp   NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_code)
);
