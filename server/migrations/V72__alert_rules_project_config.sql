-- 预警规则支持按项目单独配置：同一规则键允许不同 projects 组合并存。
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS id bigserial;
UPDATE alert_rules SET projects = ARRAY['ALL']::text[] WHERE cardinality(projects) = 0;

ALTER TABLE alert_rules DROP CONSTRAINT IF EXISTS alert_rules_pkey;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_alert_rules_key_projects ON alert_rules(key, projects);

-- 三类常规预警为系统预置规则，界面只读，不允许修改或删除。
UPDATE alert_rules SET preset = true
 WHERE projects @> ARRAY['ALL']::text[] AND key IN ('overdue','highPause','custTest');
COMMENT ON TABLE alert_rules IS '预警规则：key+projects 唯一；preset=true 为系统预置，禁止修改';
