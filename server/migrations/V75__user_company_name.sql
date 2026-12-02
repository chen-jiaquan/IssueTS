-- 用户档案新增所属公司；人员下推账号时从人员档案带出。
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name varchar(128);

UPDATE users u
   SET company_name = p.company_name
  FROM personnel p
 WHERE u.personnel_code = p.code
   AND u.company_name IS NULL
   AND NULLIF(btrim(p.company_name), '') IS NOT NULL;

COMMENT ON COLUMN users.company_name IS '所属公司（人员下推用户时从人员档案带出）';
