-- 免费版限制：同一公司最多管理的项目数、最多同时在线许可用户数（0 表示不限）
ALTER TABLE license_editions
  ADD COLUMN IF NOT EXISTS max_projects int NOT NULL DEFAULT 0 CHECK (max_projects >= 0),
  ADD COLUMN IF NOT EXISTS max_online_users int NOT NULL DEFAULT 0 CHECK (max_online_users >= 0);

UPDATE license_editions
SET default_license_count = 100,
    max_projects = 5,
    max_online_users = 100,
    description = '免费版：同一公司最多管理 5 个项目、100 个同时在线许可用户。'
WHERE code = 'FREE';

COMMENT ON COLUMN license_editions.max_projects IS '同一公司最多管理的项目数，0 表示不限';
COMMENT ON COLUMN license_editions.max_online_users IS '同一公司最多同时在线许可用户数，0 表示不限';
