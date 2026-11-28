-- 项目计划日历：在原有全局按年日历上增加项目维度。
-- project='ALL' 表示全局默认日历；具体项目配置优先于全局配置。
ALTER TABLE work_calendars ADD COLUMN IF NOT EXISTS project text NOT NULL DEFAULT 'ALL';
UPDATE work_calendars SET project = 'ALL' WHERE project IS NULL OR project = '';

ALTER TABLE work_calendars DROP CONSTRAINT IF EXISTS work_calendars_pkey;
ALTER TABLE work_calendars ADD CONSTRAINT work_calendars_pkey PRIMARY KEY (project, year);
CREATE INDEX IF NOT EXISTS ix_work_calendars_year ON work_calendars(year);

-- 确保系统至少有一份全局日历作为默认配置。
INSERT INTO work_calendars(project, year, holidays, workdays, hours_per_day)
SELECT 'ALL', EXTRACT(YEAR FROM CURRENT_DATE)::int, '{}'::date[], '{}'::date[], 8
WHERE NOT EXISTS (SELECT 1 FROM work_calendars WHERE project = 'ALL');
