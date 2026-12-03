-- 兼容旧版本快照：快照行缺少 status 时按实际日期补齐，避免变更版本后状态回退为“未开始”。
UPDATE project_plan_versions v
SET snapshot = (
  SELECT jsonb_agg(
    CASE WHEN r ? 'status' THEN r
         ELSE r || jsonb_build_object('status',
           CASE
             WHEN NULLIF(r->>'actual_end_date', '') IS NOT NULL THEN '已解决'
             WHEN NULLIF(r->>'actual_start_date', '') IS NOT NULL THEN '进行中'
             ELSE '未开始'
           END)
    END ORDER BY ord)
  FROM jsonb_array_elements(v.snapshot) WITH ORDINALITY AS t(r, ord)
)
WHERE jsonb_typeof(v.snapshot) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(v.snapshot) r
    WHERE NOT (r ? 'status')
  );
