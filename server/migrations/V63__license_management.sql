-- 许可管理：页签权限、注册说明、收费版本与公司许可数

INSERT INTO permissions(code, module, name, "desc", allow, no_assign, is_menu)
VALUES ('SECURITY_TAB_LICENSE', '用户与权限', '二级菜单·许可管理',
        '用户与权限-许可管理页签（仅管理员）', '["管理员"]'::jsonb, true, true)
ON CONFLICT (code) DO UPDATE SET module=EXCLUDED.module, name=EXCLUDED.name,
  "desc"=EXCLUDED."desc", allow=EXCLUDED.allow, no_assign=EXCLUDED.no_assign,
  is_menu=EXCLUDED.is_menu;

DELETE FROM role_permissions
WHERE perm_code='SECURITY_TAB_LICENSE' AND role_code <> 'R01';

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT 'R01', 'ALL', 'SECURITY_TAB_LICENSE'
WHERE EXISTS (SELECT 1 FROM roles WHERE code='R01')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_code, project_code, perm_code)
SELECT 'R01', p.code, 'SECURITY_TAB_LICENSE'
FROM projects p
WHERE EXISTS (SELECT 1 FROM roles WHERE code='R01')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS license_editions (
  code                 varchar(32) PRIMARY KEY,
  name                 varchar(64) NOT NULL,
  description          text NOT NULL DEFAULT '',
  default_license_count int NOT NULL DEFAULT 0 CHECK (default_license_count >= 0),
  enabled              boolean NOT NULL DEFAULT true,
  sort                 int NOT NULL DEFAULT 0,
  preset               boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS license_companies (
  id           bigserial PRIMARY KEY,
  company_name varchar(128) NOT NULL UNIQUE,
  edition_code varchar(32) REFERENCES license_editions(code) ON DELETE SET NULL,
  license_count int NOT NULL DEFAULT 0 CHECK (license_count >= 0),
  enabled      boolean NOT NULL DEFAULT true,
  note         varchar(255),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_license_companies_edition ON license_companies(edition_code);

INSERT INTO license_editions(code, name, description, default_license_count, enabled, sort, preset) VALUES
  ('FREE', '免费版', '适用于单机试用与功能验证，许可数较少，不提供专属服务。', 5, true, 10, true),
  ('STANDARD', '标准版', '适用于小型团队，支持项目与用户注册、基础权限管理和日常问题跟踪。', 30, true, 20, true),
  ('PROFESSIONAL', '专业版', '适用于多项目并行交付，支持更完整的权限隔离、统计与备份能力。', 100, true, 30, true),
  ('ENTERPRISE', '企业版', '适用于企业级部署，许可数按合同约定管理，提供完整功能与支持。', 0, true, 40, true)
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
  default_license_count=EXCLUDED.default_license_count, enabled=EXCLUDED.enabled,
  sort=EXCLUDED.sort, preset=EXCLUDED.preset, updated_at=now();
