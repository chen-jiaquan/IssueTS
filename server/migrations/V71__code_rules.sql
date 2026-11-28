-- 编码规则：问题单据新增可读编码；序列按类型/项目/日期/规则独立递增。
ALTER TABLE issues ADD COLUMN IF NOT EXISTS code varchar(64);
UPDATE issues
   SET code = 'ISS-' || to_char(created_at, 'YYYYMMDD') || '-' || lpad(seq::text, 4, '0')
 WHERE code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uk_issues_code ON issues(code);
COMMENT ON COLUMN issues.code IS '问题跟踪编码，由系统设置中的编码规则生成';

CREATE TABLE IF NOT EXISTS code_sequences (
    scope_key  text PRIMARY KEY,
    next_value bigint NOT NULL DEFAULT 1
);
COMMENT ON TABLE code_sequences IS '编码规则流水号：scope_key=类型|项目|日期|规则';
