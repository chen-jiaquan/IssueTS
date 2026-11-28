-- 角色权限按项目隔离：ALL 为全局默认模板，具体项目拥有独立授权集。
ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS project_code text NOT NULL DEFAULT 'ALL';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'role_permissions'::regclass AND contype = 'p' AND conname = 'role_permissions_pkey'
  ) THEN
    ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_pkey;
  END IF;
END $$;

ALTER TABLE role_permissions
  ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_code, project_code, perm_code);

-- 存量全局授权复制到每个项目，保证升级后行为不变。
INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT rp.role_code, p.code, rp.perm_code
FROM role_permissions rp
CROSS JOIN projects p
WHERE rp.project_code = 'ALL'
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS ix_role_permissions_role_project
  ON role_permissions(role_code, project_code);
