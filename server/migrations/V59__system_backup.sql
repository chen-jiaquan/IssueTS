-- 系统备份：仅管理员页签权限、自动备份配置与备份记录

INSERT INTO permissions(code, module, name, "desc", allow, no_assign, is_menu)
VALUES ('SECURITY_TAB_BACKUP', '用户与权限', '二级菜单·系统备份',
        '用户与权限-系统备份页签（仅管理员）', '["管理员"]'::jsonb, true, true)
ON CONFLICT (code) DO UPDATE SET module=EXCLUDED.module, name=EXCLUDED.name,
  "desc"=EXCLUDED."desc", allow=EXCLUDED.allow, no_assign=EXCLUDED.no_assign,
  is_menu=EXCLUDED.is_menu;

DELETE FROM role_permissions
WHERE perm_code='SECURITY_TAB_BACKUP' AND role_code <> 'R01';

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT 'R01', 'ALL', 'SECURITY_TAB_BACKUP'
WHERE EXISTS (SELECT 1 FROM roles WHERE code='R01')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT 'R01', p.code, 'SECURITY_TAB_BACKUP'
FROM projects p
WHERE EXISTS (SELECT 1 FROM roles WHERE code='R01')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS backup_config (
  id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled         boolean NOT NULL DEFAULT false,
  frequency       varchar(16) NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily','interval')),
  hour            int NOT NULL DEFAULT 2 CHECK (hour BETWEEN 0 AND 23),
  minute          int NOT NULL DEFAULT 0 CHECK (minute BETWEEN 0 AND 59),
  interval_hours  int NOT NULL DEFAULT 24 CHECK (interval_hours BETWEEN 1 AND 720),
  scope           varchar(16) NOT NULL DEFAULT 'all' CHECK (scope IN ('all','projects')),
  projects        jsonb NOT NULL DEFAULT '[]'::jsonb,
  retention_days  int NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 365),
  last_run_at     timestamptz,
  next_run_at     timestamptz,
  last_status     varchar(16),
  updated_by      varchar(64),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

INSERT INTO backup_config(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS backup_records (
  id           bigserial PRIMARY KEY,
  mode         varchar(8) NOT NULL CHECK (mode IN ('manual','auto')),
  scope        varchar(16) NOT NULL CHECK (scope IN ('all','projects')),
  projects     jsonb NOT NULL DEFAULT '[]'::jsonb,
  status       varchar(16) NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','failed')),
  file_name    text,
  file_path    text,
  file_format  varchar(8),
  size_bytes   bigint,
  checksum     varchar(64),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  triggered_by varchar(64),
  error        text,
  restored_at  timestamptz,
  restored_by  varchar(64)
);

CREATE INDEX IF NOT EXISTS idx_backup_records_started_at ON backup_records(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_backup_records_status ON backup_records(status);
