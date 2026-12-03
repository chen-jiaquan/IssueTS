-- 手工待办会议看板标记：默认否，与项目计划/问题共用同一展示与编辑规则。
ALTER TABLE todos ADD COLUMN IF NOT EXISTS meeting_board boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN todos.meeting_board IS '会议看板';

CREATE INDEX IF NOT EXISTS idx_todos_meeting_board ON todos(meeting_board) WHERE meeting_board;
