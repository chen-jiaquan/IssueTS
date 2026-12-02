-- 修复历史数据：旧版项目申请在审核前就创建了可登录的项目经理账号。
-- 1) 从用户与人员档案中移除“申请中”项目的归属，避免审核前获得项目权限；
-- 2) 对移除后不再拥有任何已生效项目的普通账号执行停用（内置 admin 与显式 ALL 授权除外）。

UPDATE users u
SET projects = COALESCE(projects, '[]'::jsonb) - p.code
FROM projects p
WHERE p.status = '申请中'
  AND p.enabled = false
  AND (u.personnel_code = p.manager_code OR u.username = lower(p.manager_code));

UPDATE personnel pe
SET projects = COALESCE(projects, '[]'::jsonb) - p.code
FROM projects p
WHERE p.status = '申请中'
  AND p.enabled = false
  AND pe.code = p.manager_code;

UPDATE users u
SET status = '停用'
WHERE u.status = '启用'
  AND lower(u.username) <> 'admin'
  AND NOT (COALESCE(u.projects, '[]'::jsonb) ? 'ALL')
  AND NOT EXISTS (
    SELECT 1
    FROM projects p
    WHERE p.status = '已生效'
      AND p.enabled = true
      AND COALESCE(u.projects, '[]'::jsonb) ? p.code
  );
