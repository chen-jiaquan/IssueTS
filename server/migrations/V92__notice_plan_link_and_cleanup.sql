-- 公告/提醒关联计划，并在源问题或计划删除时自动清理对应提醒。
ALTER TABLE notices ADD COLUMN IF NOT EXISTS plan_id varchar(64);
CREATE INDEX IF NOT EXISTS idx_notices_plan_id ON notices(plan_id);
COMMENT ON COLUMN notices.plan_id IS '关联的项目计划 id（计划负责人提醒）';

-- 存量数据：清理已不存在问题对应的提醒。
DELETE FROM notices n
WHERE n.issue_seq IS NOT NULL
  AND n.issue_seq ~ '^\d+$'
  AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.seq::text = n.issue_seq);

CREATE OR REPLACE FUNCTION issuests_cleanup_issue_notices()
RETURNS trigger AS $$
BEGIN
  DELETE FROM notices WHERE issue_seq = OLD.seq::text;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_issuests_cleanup_issue_notices ON issues;
CREATE TRIGGER trg_issuests_cleanup_issue_notices
AFTER DELETE ON issues
FOR EACH ROW EXECUTE FUNCTION issuests_cleanup_issue_notices();

CREATE OR REPLACE FUNCTION issuests_cleanup_plan_notices()
RETURNS trigger AS $$
BEGIN
  DELETE FROM notices WHERE plan_id = OLD.id::text;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_issuests_cleanup_plan_notices ON project_plans;
CREATE TRIGGER trg_issuests_cleanup_plan_notices
AFTER DELETE ON project_plans
FOR EACH ROW EXECUTE FUNCTION issuests_cleanup_plan_notices();
