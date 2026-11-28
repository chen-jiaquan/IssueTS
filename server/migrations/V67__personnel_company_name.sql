-- 人员档案新增所属公司：新必填项由服务层与接口校验保证，存量按所属项目所属公司回填。
ALTER TABLE personnel
  ADD COLUMN IF NOT EXISTS company_name varchar(128);

UPDATE personnel p
SET company_name = (
  SELECT btrim(pr.company_name)
  FROM projects pr
  WHERE pr.code = ANY (ARRAY(SELECT jsonb_array_elements_text(p.projects)))
    AND pr.company_name IS NOT NULL AND btrim(pr.company_name) <> ''
  LIMIT 1
)
WHERE p.company_name IS NULL OR btrim(p.company_name) = '';

COMMENT ON COLUMN personnel.company_name IS '人员所属公司，新增人员与用户注册时必填';
