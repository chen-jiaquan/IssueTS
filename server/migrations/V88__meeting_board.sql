-- 会议看板标记：问题与项目计划共用，默认否；标记为是的数据在工作台“会议看板”页签展示与编辑。
ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS meeting_board boolean NOT NULL DEFAULT false;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS meeting_board boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN project_plans.meeting_board IS '会议看板';
COMMENT ON COLUMN issues.meeting_board IS '会议看板';

CREATE INDEX IF NOT EXISTS idx_project_plans_meeting_board ON project_plans(meeting_board) WHERE meeting_board;
CREATE INDEX IF NOT EXISTS idx_issues_meeting_board ON issues(meeting_board) WHERE meeting_board;
