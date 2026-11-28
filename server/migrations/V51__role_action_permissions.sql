-- 按钮/字段权限支持“角色 × 项目”维度，供按钮权限页批量授权使用。
CREATE TABLE IF NOT EXISTS role_button_permissions (
  role_code text NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  project_code text NOT NULL,
  perm_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, project_code, perm_code)
);

CREATE TABLE IF NOT EXISTS role_field_permissions (
  role_code text NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  project_code text NOT NULL,
  module text NOT NULL,
  field_key text NOT NULL,
  mode text NOT NULL DEFAULT 'edit' CHECK (mode IN ('edit', 'readonly', 'hidden')),
  PRIMARY KEY (role_code, project_code, module, field_key)
);

CREATE INDEX IF NOT EXISTS ix_role_button_permissions_lookup
  ON role_button_permissions(role_code, project_code);
CREATE INDEX IF NOT EXISTS ix_role_field_permissions_lookup
  ON role_field_permissions(role_code, project_code, module);
