-- 修复历史自动提醒：node-pg 已把 JS 数组序列化为 PG 数组字面量，
-- 旧写入又用 ARRAY[$n] 再包一层，导致 recipients/projects 元素变成 '{"张三"}'，
-- 接收人/项目匹配失败，只有具备 DASH_NOTICE 的管理员能看到。
UPDATE notices n
SET projects = CASE
      WHEN cardinality(COALESCE(n.projects, '{}'::text[])) = 1
       AND n.projects[1] LIKE '{%}'
        THEN ARRAY[trim(both '"' from btrim(n.projects[1], '{}'))]::text[]
      ELSE COALESCE(n.projects, '{}'::text[])
    END,
    recipients = CASE
      WHEN cardinality(COALESCE(n.recipients, '{}'::text[])) = 1
       AND n.recipients[1] LIKE '{%}'
        THEN ARRAY[trim(both '"' from btrim(n.recipients[1], '{}'))]::text[]
      ELSE COALESCE(n.recipients, '{}'::text[])
    END
WHERE (cardinality(COALESCE(n.projects, '{}'::text[])) = 1 AND n.projects[1] LIKE '{%}')
   OR (cardinality(COALESCE(n.recipients, '{}'::text[])) = 1 AND n.recipients[1] LIKE '{%}');

-- 按修复后的接收人姓名和项目重新派生人员编码，恢复按编码匹配。
UPDATE notices n
SET recipient_codes = (
  SELECT COALESCE(array_agg(c.code ORDER BY x.ord) FILTER (WHERE c.code IS NOT NULL), '{}'::text[])
  FROM unnest(COALESCE(n.recipients, '{}'::text[])) WITH ORDINALITY AS x(name, ord)
  LEFT JOIN LATERAL (
    SELECT p.code
    FROM personnel p
    WHERE p.name = btrim(x.name)
    ORDER BY
      CASE WHEN EXISTS (
        SELECT 1 FROM unnest(COALESCE(n.projects, '{}'::text[])) np
        WHERE p.projects ? np
      ) THEN 0 ELSE 1 END,
      p.code
    LIMIT 1
  ) c ON true
)
WHERE cardinality(COALESCE(n.recipients, '{}'::text[])) > 0;
