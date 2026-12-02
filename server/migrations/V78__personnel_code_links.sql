-- 业务对象改用人员编码关联；姓名列保留用于展示和历史兼容。
-- 一次性回填优先取「所属项目/公司匹配」的人员，避免同名跨公司串扰。
ALTER TABLE issues ADD COLUMN IF NOT EXISTS reporter_code varchar(32);
ALTER TABLE issues ADD COLUMN IF NOT EXISTS owner_code varchar(32);
ALTER TABLE issues ADD COLUMN IF NOT EXISTS developer_code varchar(32);
ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS owner_code varchar(32);
ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS assistant1_codes text[] NOT NULL DEFAULT '{}';
ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS assistant2_codes text[] NOT NULL DEFAULT '{}';
ALTER TABLE todos ADD COLUMN IF NOT EXISTS owner_code varchar(32);
ALTER TABLE notices ADD COLUMN IF NOT EXISTS recipient_codes text[] NOT NULL DEFAULT '{}';
ALTER TABLE issue_logs ADD COLUMN IF NOT EXISTS before_code varchar(32);
ALTER TABLE issue_logs ADD COLUMN IF NOT EXISTS after_code varchar(32);

CREATE OR REPLACE FUNCTION pg_temp.person_code_for(name_text text, project_code text)
RETURNS varchar(32) AS $$
  SELECT p.code
  FROM personnel p
  WHERE p.name = btrim(name_text)
  ORDER BY
    CASE WHEN project_code IS NOT NULL AND p.projects ? project_code THEN 0 ELSE 1 END,
    CASE WHEN project_code IS NOT NULL
              AND p.company_name = (SELECT company_name FROM projects WHERE code = project_code) THEN 0 ELSE 1 END,
    p.code
  LIMIT 1
$$ LANGUAGE sql STABLE;

UPDATE issues i SET reporter_code = pg_temp.person_code_for(i.reporter, i.project)
  WHERE i.reporter_code IS NULL AND NULLIF(btrim(COALESCE(i.reporter, '')), '') IS NOT NULL;
UPDATE issues i SET owner_code = pg_temp.person_code_for(i.owner, i.project)
  WHERE i.owner_code IS NULL AND NULLIF(btrim(COALESCE(i.owner, '')), '') IS NOT NULL;
UPDATE issues i SET developer_code = pg_temp.person_code_for(i.developer, i.project)
  WHERE i.developer_code IS NULL AND NULLIF(btrim(COALESCE(i.developer, '')), '') IS NOT NULL;

UPDATE project_plans p SET owner_code = pg_temp.person_code_for(p.owner, p.project)
  WHERE p.owner_code IS NULL AND NULLIF(btrim(COALESCE(p.owner, '')), '') IS NOT NULL;
UPDATE project_plans p SET assistant1_codes = (
    SELECT COALESCE(array_agg(code ORDER BY ord) FILTER (WHERE code IS NOT NULL), '{}'::text[])
    FROM (
      SELECT x.ord, pg_temp.person_code_for(x.name, p.project) AS code
      FROM regexp_split_to_table(COALESCE(p.assistant1, ''), '[,，、]') WITH ORDINALITY AS x(name, ord)
    ) s
  )
  WHERE NULLIF(btrim(COALESCE(p.assistant1, '')), '') IS NOT NULL;
UPDATE project_plans p SET assistant2_codes = (
    SELECT COALESCE(array_agg(code ORDER BY ord) FILTER (WHERE code IS NOT NULL), '{}'::text[])
    FROM (
      SELECT x.ord, pg_temp.person_code_for(x.name, p.project) AS code
      FROM regexp_split_to_table(COALESCE(p.assistant2, ''), '[,，、]') WITH ORDINALITY AS x(name, ord)
    ) s
  )
  WHERE NULLIF(btrim(COALESCE(p.assistant2, '')), '') IS NOT NULL;

UPDATE todos t SET owner_code = (
    SELECT code FROM personnel p
    WHERE p.name = btrim(t.owner)
    ORDER BY
      CASE WHEN EXISTS (
        SELECT 1 FROM unnest(COALESCE(t.projects, '{}'::text[])) tp
        WHERE p.projects ? tp
      ) THEN 0 ELSE 1 END,
      p.code
    LIMIT 1
  )
  WHERE t.owner_code IS NULL AND NULLIF(btrim(COALESCE(t.owner, '')), '') IS NOT NULL;

UPDATE notices n SET recipient_codes = (
    SELECT COALESCE(array_agg(code ORDER BY ord) FILTER (WHERE code IS NOT NULL), '{}'::text[])
    FROM (
      SELECT x.ord, (
        SELECT p.code FROM personnel p
        WHERE p.name = btrim(x.name)
        ORDER BY
          CASE WHEN EXISTS (
            SELECT 1 FROM unnest(COALESCE(n.projects, '{}'::text[])) np
            WHERE p.projects ? np
          ) THEN 0 ELSE 1 END,
          p.code
        LIMIT 1
      ) AS code
      FROM unnest(COALESCE(n.recipients, '{}'::text[])) WITH ORDINALITY AS x(name, ord)
    ) s
  )
  WHERE NULLIF(array_to_string(COALESCE(n.recipients, '{}'::text[]), ','), '') IS NOT NULL;

UPDATE issue_logs l SET before_code = pg_temp.person_code_for(l.before_value, i.project),
                        after_code = pg_temp.person_code_for(l.after_value, i.project)
  FROM issues i
  WHERE i.id = l.issue_id
    AND (l.before_code IS NULL OR l.after_code IS NULL);

DROP FUNCTION pg_temp.person_code_for(text, text);

CREATE INDEX IF NOT EXISTS idx_issues_owner_code ON issues(owner_code);
CREATE INDEX IF NOT EXISTS idx_issues_developer_code ON issues(developer_code);
CREATE INDEX IF NOT EXISTS idx_issues_reporter_code ON issues(reporter_code);
CREATE INDEX IF NOT EXISTS idx_project_plans_owner_code ON project_plans(owner_code);
CREATE INDEX IF NOT EXISTS idx_todos_owner_code ON todos(owner_code);
