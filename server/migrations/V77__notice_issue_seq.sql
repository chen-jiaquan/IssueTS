-- 工作台提醒关联问题编号，便于消息直接跳转到问题明细。
ALTER TABLE notices ADD COLUMN IF NOT EXISTS issue_seq varchar(64);

CREATE INDEX IF NOT EXISTS idx_notices_issue_seq ON notices(issue_seq);

COMMENT ON COLUMN notices.issue_seq IS '关联的问题编号（问题变更提醒）';
