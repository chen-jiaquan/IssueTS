-- 人员判重口径改为"公司+姓名"：移除全局姓名唯一约束，改为非唯一索引辅助查询。
ALTER TABLE personnel DROP CONSTRAINT IF EXISTS personnel_name_key;
CREATE INDEX IF NOT EXISTS idx_personnel_company_name
  ON personnel (btrim(company_name), lower(trim(name)));
