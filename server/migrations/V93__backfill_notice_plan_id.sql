-- 回填 V92 之前产生的计划提醒 plan_id，并清理源计划已不存在的历史提醒。
-- 匹配优先级：项目+内容序号（兼容标题变更） > 项目+标题（唯一候选）。

-- 1) 按“项目 + 内容中的序号”唯一匹配。
WITH legacy AS (
  SELECT n.id, n.projects,
         substring(n.content from '序号 ([0-9]+(\.[0-9]+)*)') AS plan_seq
  FROM notices n
  WHERE n.plan_id IS NULL
    AND n.issue_seq IS NULL
    AND n.title LIKE '项目计划「%'
    AND (n.content LIKE '你被指定为负责人%' OR n.content LIKE '负责人由%')
), candidates AS (
  SELECT l.id, min(p.id) AS plan_id
  FROM legacy l
  JOIN project_plans p
    ON p.project = ANY(COALESCE(l.projects, '{}'::text[]))
   AND p.seq_no = l.plan_seq
  WHERE l.plan_seq IS NOT NULL
  GROUP BY l.id
  HAVING count(DISTINCT p.id) = 1
)
UPDATE notices n
SET plan_id = c.plan_id
FROM candidates c
WHERE n.id = c.id;

-- 2) 序号不可用或未命中时，按“项目 + 标题”唯一匹配。
WITH legacy AS (
  SELECT n.id, n.projects,
         substring(n.title from '项目计划「([^」]+)」') AS plan_title
  FROM notices n
  WHERE n.plan_id IS NULL
    AND n.issue_seq IS NULL
    AND n.title LIKE '项目计划「%'
    AND (n.content LIKE '你被指定为负责人%' OR n.content LIKE '负责人由%')
), candidates AS (
  SELECT l.id, min(p.id) AS plan_id
  FROM legacy l
  JOIN project_plans p
    ON p.project = ANY(COALESCE(l.projects, '{}'::text[]))
   AND p.title = l.plan_title
  WHERE l.plan_title IS NOT NULL
  GROUP BY l.id
  HAVING count(DISTINCT p.id) = 1
)
UPDATE notices n
SET plan_id = c.plan_id
FROM candidates c
WHERE n.id = c.id;

-- 3) 仍匹配不到现存计划的计划类提醒，视为源计划已删除并清理。
DELETE FROM notices n
WHERE n.plan_id IS NULL
  AND n.issue_seq IS NULL
  AND n.title LIKE '项目计划「%'
  AND (n.content LIKE '你被指定为负责人%' OR n.content LIKE '负责人由%')
  AND NOT EXISTS (
    SELECT 1
    FROM project_plans p
    WHERE p.project = ANY(COALESCE(n.projects, '{}'::text[]))
      AND (
        p.seq_no = substring(n.content from '序号 ([0-9]+(\.[0-9]+)*)')
        OR p.title = substring(n.title from '项目计划「([^」]+)」')
      )
  );
