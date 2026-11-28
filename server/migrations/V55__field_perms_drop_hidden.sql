-- 字段权限不再提供“隐藏”模式，存量配置统一降级为只读。
UPDATE role_field_permissions SET mode = 'readonly' WHERE mode = 'hidden';

-- 公式计算/自动生成/规则禁止编辑的字段不再纳入字段权限配置表。
DELETE FROM role_field_permissions
WHERE (module = 'plan' AND field_key IN ('hours', 'man_days', 'planned_amount', 'actual_amount', 'status'))
   OR (module = 'issue' AND field_key IN ('seq', 'status'));

-- 收紧数据库 CHECK 约束，禁止再次写入 hidden。
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'role_field_permissions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%hidden%'
  LOOP
    EXECUTE format('ALTER TABLE role_field_permissions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE role_field_permissions DROP CONSTRAINT IF EXISTS role_field_permissions_mode_check;
ALTER TABLE role_field_permissions
  ADD CONSTRAINT role_field_permissions_mode_check CHECK (mode IN ('edit', 'readonly'));
